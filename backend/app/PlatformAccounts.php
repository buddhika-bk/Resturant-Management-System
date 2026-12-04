<?php

namespace App;

use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use stdClass;

class PlatformAccounts
{
    private const STAFF_ROLES = ['platform_manager', 'finance'];

    public function updateProfile(Request $request): JsonResponse
    {
        $id = Pos::user($request)->id;
        $this->normalizeEmail($request);
        $input = $request->validate($this->identityRules($id) + [
            'currentPassword' => 'sometimes|nullable|string|max:200',
        ]);

        $result = $this->save(function () use ($request, $id, $input) {
            $old = $this->platformUsers()->where('active', true)->lockForUpdate()->find($id);
            abort_if(! $old, 401, 'Your sign-in has expired.');

            $fields = array_intersect_key($input, array_flip(['name', 'email', 'password']));
            abort_if($fields === [], 422, 'Enter a profile change.');
            $hasNewPassword = isset($fields['password']);
            $credentialsChanged = $hasNewPassword || (isset($fields['email']) && $fields['email'] !== $old->email);
            if ($credentialsChanged && ! password_verify($input['currentPassword'] ?? '', $old->password)) {
                Pos::issue('currentPassword', 'Enter your current password to change your email or password.');
            }
            if ($hasNewPassword) {
                $fields['password'] = $this->hashPassword($fields['password']);
            }

            $this->platformUsers()->where('id', $id)->update($fields);
            if ($credentialsChanged) {
                DB::table('access_tokens')->where('user_id', $id)->where('id', '<>', $request->attributes->get('accessTokenId'))->delete();
            }
            $updated = $this->platformUsers()->find($id);
            $result = Access::userData($updated);
            Pos::audit($request, 'platform.profile_updated', $updated->name, null, $hasNewPassword ? 'Password changed' : null, Access::userData($old), $result);

            return $result;
        });

        return Pos::data($result);
    }

    public function staff(): JsonResponse
    {
        return Pos::data($this->platformUsers()->whereIn('role', self::STAFF_ROLES)->orderBy('name')->orderBy('id')->get()
            ->map(fn (stdClass $user) => $this->staffData($user)));
    }

    public function createStaff(Request $request): JsonResponse
    {
        return $this->saveStaff($request, null);
    }

    public function updateStaff(Request $request, int $id): JsonResponse
    {
        return $this->saveStaff($request, $id);
    }

    private function saveStaff(Request $request, ?int $id): JsonResponse
    {
        $this->normalizeEmail($request);
        $presence = $id === null ? 'required' : 'sometimes';
        $input = $request->validate($this->identityRules($id) + [
            'role' => [$presence, 'required', Rule::in(self::STAFF_ROLES)], 'active' => 'sometimes|required|boolean',
        ]);
        abort_if($input === [], 422, 'Enter a staff account change.');

        $result = $this->save(function () use ($request, $id, $input) {
            $old = null;
            if ($id !== null) {
                $old = $this->platformUsers()->whereIn('role', self::STAFF_ROLES)->lockForUpdate()->find($id);
                abort_if(! $old, 404, 'Staff account not found.');
            }

            $fields = $input;
            if (isset($fields['password'])) {
                $fields['password'] = $this->hashPassword($fields['password']);
            }
            if ($old) {
                $this->platformUsers()->where('id', $id)->update($fields);
                if (isset($fields['password']) || ($fields['email'] ?? $old->email) !== $old->email ||
                    ($fields['role'] ?? $old->role) !== $old->role || ! ($fields['active'] ?? $old->active)) {
                    DB::table('access_tokens')->where('user_id', $id)->delete();
                }
            } else {
                $id = $this->platformUsers()->insertGetId(['scope' => 'platform'] + $fields);
            }

            $result = $this->staffData($this->platformUsers()->find($id));
            Pos::audit($request, $old ? 'platform.staff_updated' : 'platform.staff_created', $result['name'], null,
                $old && isset($fields['password']) ? 'Password reset' : null, $old ? $this->staffData($old) : null, $result);

            return $result;
        });

        return Pos::data($result, $id === null ? 201 : 200);
    }

    private function platformUsers(): Builder
    {
        return DB::table('users')->where('scope', 'platform');
    }

    private function staffData(stdClass $user): array
    {
        return ['id' => $user->id, 'name' => $user->name, 'email' => $user->email, 'role' => $user->role, 'active' => (bool) $user->active];
    }

    private function identityRules(?int $id): array
    {
        $presence = $id === null ? 'required' : 'sometimes';

        return [
            'name' => [$presence, 'required', 'string', 'max:120'],
            'email' => [$presence, 'required', 'email', 'max:254', Rule::unique('users')->where('scope', 'platform')->ignore($id)],
            'password' => [$presence, 'required', 'string', 'min:10', 'max:72'],
        ];
    }

    private function normalizeEmail(Request $request): void
    {
        if (is_string($request->input('email'))) {
            $request->merge(['email' => strtolower(trim($request->input('email')))]);
        }
    }

    private function hashPassword(string $password): string
    {
        if (strlen($password) > 72 || str_contains($password, "\0")) {
            Pos::issue('password', 'The password must be at most 72 bytes and contain no null characters.');
        }

        return password_hash($password, PASSWORD_DEFAULT);
    }

    private function save(callable $work): array
    {
        try {
            return DB::transaction($work, 3);
        } catch (UniqueConstraintViolationException) {
            Pos::issue('email', 'This email is already registered for a platform account.');
        }
    }
}
