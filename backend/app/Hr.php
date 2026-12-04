<?php

namespace App;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use stdClass;

/**
 * Employees and monthly payroll. Each payroll run posts to the chart of accounts:
 *   Dr 6100 Salaries and wages (gross), Dr 6110 EPF employer 12%, Dr 6120 ETF 3%
 *   Cr 2300 Salaries payable (net), Cr 2310 EPF payable (8% + 12%), Cr 2320 ETF payable, Cr 1310 Staff advances (deductions)
 * Paying a run posts Dr 2300 Salaries payable / Cr the chosen cash or bank account.
 */
class Hr
{
    public const EPF_EMPLOYEE_BPS = 800;
    public const EPF_EMPLOYER_BPS = 1200;
    public const ETF_BPS = 300;

    public function employees(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        return Pos::data(Pos::table('employees', $business->id)->orderBy('code')->get()->map(fn (stdClass $row) => self::employeeData($row)));
    }

    public function createEmployee(Request $request): JsonResponse
    {
        return $this->saveEmployee($request);
    }

    public function updateEmployee(Request $request, int $id): JsonResponse
    {
        return $this->saveEmployee($request, $id);
    }

    private function saveEmployee(Request $request, ?int $id = null): JsonResponse
    {
        $data = Pos::transaction($request, function (stdClass $business) use ($request, $id) {
            $existing = $id === null ? null : Pos::find('employees', $business->id, $id);
            $presence = $existing ? 'sometimes' : 'required';
            $input = $request->validate([
                'code' => [$presence, 'required', 'string', 'max:20', Rule::unique('employees', 'code')->where('business_id', $business->id)->ignore($id)],
                'name' => "$presence|required|string|max:120", 'nic' => 'sometimes|nullable|string|max:20',
                'designation' => 'sometimes|nullable|string|max:80', 'department' => 'sometimes|nullable|string|max:80',
                'phone' => 'sometimes|nullable|string|max:40', 'email' => 'sometimes|nullable|email|max:254',
                'joinedOn' => 'sometimes|nullable|date_format:Y-m-d', 'basicSalary' => "$presence|required|integer|between:0,100000000000",
                'allowances' => 'sometimes|integer|between:0,100000000000', 'epfNumber' => 'sometimes|nullable|string|max:30',
                'storeId' => 'sometimes|nullable|integer|min:1', 'active' => 'sometimes|boolean',
            ]);
            if (! empty($input['storeId'])) {
                Pos::find('stores', $business->id, $input['storeId']);
            }
            $fields = Pos::clean($input, ['joinedOn' => 'joined_on', 'basicSalary' => 'basic_salary', 'epfNumber' => 'epf_number', 'storeId' => 'store_id']);
            foreach (['nic', 'designation', 'department', 'phone', 'email', 'epf_number'] as $text) {
                if (array_key_exists($text, $fields)) {
                    $fields[$text] = (string) ($fields[$text] ?? '');
                }
            }
            if ($existing) {
                if ($fields) {
                    Pos::table('employees', $business->id)->where('id', $id)->update($fields);
                }
            } else {
                $id = DB::table('employees')->insertGetId(['business_id' => $business->id] + $fields);
            }
            $after = self::employeeData(Pos::find('employees', $business->id, $id));
            Pos::audit($request, $existing ? 'hr.employee_updated' : 'hr.employee_created', $after['name'], $business->id, null, $existing ? self::employeeData($existing) : null, $after);
            return $after;
        });
        return Pos::data($data, $id === null ? 201 : 200);
    }

    public function payroll(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $runs = Pos::table('payroll_runs', $business->id)->orderByDesc('period')->limit(60)->get();
        $lines = Pos::table('payroll_lines', $business->id)->whereIn('payroll_run_id', $runs->pluck('id'))
            ->join('employees', 'employees.id', '=', 'payroll_lines.employee_id')
            ->select('payroll_lines.*', 'employees.name', 'employees.code', 'employees.designation')->orderBy('employees.code')->get()->groupBy('payroll_run_id');
        return Pos::data([
            'rates' => ['epfEmployeeBps' => self::EPF_EMPLOYEE_BPS, 'epfEmployerBps' => self::EPF_EMPLOYER_BPS, 'etfBps' => self::ETF_BPS],
            'runs' => $runs->map(fn (stdClass $run) => self::runData($run, $lines->get($run->id, collect())))->values(),
        ]);
    }

    public function runPayroll(Request $request): JsonResponse
    {
        $input = $request->validate([
            'period' => 'required|date_format:Y-m', 'date' => 'required|date_format:Y-m-d',
            'adjustments' => 'sometimes|array|max:500', 'adjustments.*.employeeId' => 'required|integer|min:1|distinct',
            'adjustments.*.overtime' => 'sometimes|integer|between:0,100000000000', 'adjustments.*.deductions' => 'sometimes|integer|between:0,100000000000',
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            abort_if($input['date'] > AccountingLedger::localDate($business), 422, 'The payroll date cannot be in the future.');
            abort_if(Pos::table('payroll_runs', $business->id)->where('period', $input['period'])->exists(), 409, 'Payroll for this month has already been posted.');
            $employees = Pos::table('employees', $business->id)->where('active', true)->orderBy('code')->get();
            abort_if($employees->isEmpty(), 422, 'Add active employees before running payroll.');
            $adjustments = collect($input['adjustments'] ?? [])->keyBy('employeeId');
            foreach ($adjustments->keys() as $employeeId) {
                abort_unless($employees->contains('id', $employeeId), 422, 'Payroll adjustments must be for active employees.');
            }
            $lines = [];
            foreach ($employees as $employee) {
                $adjustment = $adjustments->get($employee->id, []);
                $basic = (int) $employee->basic_salary;
                $allowances = (int) $employee->allowances;
                $overtime = (int) ($adjustment['overtime'] ?? 0);
                $deductions = (int) ($adjustment['deductions'] ?? 0);
                $epfBase = $basic + $allowances; // EPF and ETF apply to fixed earnings, not overtime.
                $gross = $epfBase + $overtime;
                $epfEmployee = intdiv($epfBase * self::EPF_EMPLOYEE_BPS + 5000, 10000);
                $epfEmployer = intdiv($epfBase * self::EPF_EMPLOYER_BPS + 5000, 10000);
                $etf = intdiv($epfBase * self::ETF_BPS + 5000, 10000);
                $net = $gross - $epfEmployee - $deductions;
                abort_if($net < 0, 422, "Deductions for {$employee->name} exceed their pay after EPF.");
                $lines[] = [
                    'business_id' => $business->id, 'employee_id' => $employee->id, 'basic' => $basic, 'allowances' => $allowances,
                    'overtime' => $overtime, 'deductions' => $deductions, 'gross' => $gross, 'epf_employee' => $epfEmployee,
                    'epf_employer' => $epfEmployer, 'etf' => $etf, 'net' => $net,
                ];
            }
            $sum = fn (string $key) => array_sum(array_column($lines, $key));
            $totals = ['gross' => $sum('gross'), 'epf_employee' => $sum('epf_employee'), 'epf_employer' => $sum('epf_employer'),
                'etf' => $sum('etf'), 'deductions' => $sum('deductions'), 'net' => $sum('net')];
            $runId = DB::table('payroll_runs')->insertGetId(['business_id' => $business->id, 'period' => $input['period'], 'date' => $input['date'],
                'status' => 'posted', 'created_at' => Pos::now()] + $totals);
            DB::table('payroll_lines')->insert(array_map(fn (array $line) => $line + ['payroll_run_id' => $runId], $lines));
            $journal = AccountingLedger::post($business, $input['date'], 'payroll', (string) $runId, 'Payroll for '.$input['period'], [
                ['code' => '6100', 'debit' => $totals['gross'], 'memo' => 'Gross salaries and wages'],
                ['code' => '6110', 'debit' => $totals['epf_employer'], 'memo' => 'EPF employer contribution 12%'],
                ['code' => '6120', 'debit' => $totals['etf'], 'memo' => 'ETF contribution 3%'],
                ['code' => '2300', 'credit' => $totals['net'], 'memo' => 'Net salaries payable'],
                ['code' => '2310', 'credit' => $totals['epf_employee'] + $totals['epf_employer'], 'memo' => 'EPF payable 8% + 12%'],
                ['code' => '2320', 'credit' => $totals['etf'], 'memo' => 'ETF payable 3%'],
                ['code' => '1310', 'credit' => $totals['deductions'], 'memo' => 'Advances and other deductions recovered'],
            ]);
            Pos::table('payroll_runs', $business->id)->where('id', $runId)->update(['journal_id' => $journal->id]);
            Pos::audit($request, 'hr.payroll_posted', 'Payroll '.$input['period'], $business->id, null, null, $totals);
            return ['id' => $runId, 'journalId' => $journal->id] + $totals;
        });
        return Pos::data($result, 201);
    }

    public function payPayroll(Request $request, int $id): JsonResponse
    {
        $input = $request->validate(['date' => 'required|date_format:Y-m-d', 'accountId' => 'required|integer|min:1']);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $run = Pos::find('payroll_runs', $business->id, $id);
            abort_if($run->status === 'paid', 409, 'This payroll has already been paid.');
            abort_if($input['date'] < $run->date || $input['date'] > AccountingLedger::localDate($business), 422, 'Choose a payment date from the payroll date through today.');
            $account = AccountingLedger::accounts($business)->firstWhere('id', $input['accountId']);
            abort_unless($account && $account->banking && $account->active, 422, 'Choose an active cash or bank account.');
            $journal = AccountingLedger::post($business, $input['date'], 'payroll_payment', (string) $run->id, 'Salary payment for '.$run->period, [
                ['code' => '2300', 'debit' => (int) $run->net], ['accountId' => $account->id, 'credit' => (int) $run->net],
            ]);
            Pos::table('payroll_runs', $business->id)->where('id', $id)->update(['status' => 'paid', 'payment_journal_id' => $journal->id, 'paid_at' => Pos::now()]);
            Pos::audit($request, 'hr.payroll_paid', 'Payroll '.$run->period, $business->id, null, null, ['accountId' => $account->id, 'net' => (int) $run->net]);
            return ['id' => $run->id, 'journalId' => $journal->id];
        });
        return Pos::data($result);
    }

    private static function employeeData(stdClass $row): array
    {
        return [
            'id' => $row->id, 'code' => $row->code, 'name' => $row->name, 'nic' => $row->nic, 'designation' => $row->designation,
            'department' => $row->department, 'phone' => $row->phone, 'email' => $row->email, 'joinedOn' => $row->joined_on,
            'basicSalary' => (int) $row->basic_salary, 'allowances' => (int) $row->allowances, 'epfNumber' => $row->epf_number,
            'storeId' => $row->store_id, 'active' => (bool) $row->active,
        ];
    }

    private static function runData(stdClass $run, $lines): array
    {
        return [
            'id' => $run->id, 'period' => $run->period, 'date' => $run->date, 'status' => $run->status,
            'gross' => (int) $run->gross, 'epfEmployee' => (int) $run->epf_employee, 'epfEmployer' => (int) $run->epf_employer,
            'etf' => (int) $run->etf, 'deductions' => (int) $run->deductions, 'net' => (int) $run->net,
            'journalId' => $run->journal_id, 'paymentJournalId' => $run->payment_journal_id, 'paidAt' => $run->paid_at,
            'lines' => $lines->map(fn (stdClass $line) => [
                'employeeId' => $line->employee_id, 'code' => $line->code, 'name' => $line->name, 'designation' => $line->designation,
                'basic' => (int) $line->basic, 'allowances' => (int) $line->allowances, 'overtime' => (int) $line->overtime,
                'deductions' => (int) $line->deductions, 'gross' => (int) $line->gross, 'epfEmployee' => (int) $line->epf_employee,
                'epfEmployer' => (int) $line->epf_employer, 'etf' => (int) $line->etf, 'net' => (int) $line->net,
            ])->values(),
        ];
    }
}
