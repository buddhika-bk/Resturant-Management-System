<?php

namespace App;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use stdClass;

class Branding
{
    private const MAX_LOGO_BYTES = 512 * 1024;
    private const MAX_LOGO_DIMENSION = 2048;

    public function show(Request $request): JsonResponse
    {
        return Pos::data(self::forBusiness(Pos::business($request)));
    }

    public function update(Request $request): JsonResponse
    {
        abort_if(strlen($request->getContent()) > 1500000, 413, 'The branding request is too large.');

        $maxDataUrl = 4 * (int) ceil(self::MAX_LOGO_BYTES / 3) + strlen('data:image/jpeg;base64,');
        $hexColor = ['sometimes', 'required', 'string', 'regex:/^#[0-9a-fA-F]{6}$/D'];
        $input = $request->validate([
            'logo' => ['sometimes', 'nullable', 'string', "max:$maxDataUrl"],
            'theme' => ['sometimes', 'nullable', 'array:mode,primary,secondary', 'required_array_keys:mode,primary,secondary'],
            'theme.mode' => ['sometimes', 'required', Rule::in(['solid', 'gradient'])],
            'theme.primary' => $hexColor,
            'theme.secondary' => $hexColor,
        ], [
            'logo.max' => 'The logo must be 512 KB or smaller.',
            'theme.primary.regex' => 'Use a six-digit HEX code such as #15956D.',
            'theme.secondary.regex' => 'Use a six-digit HEX code such as #15956D.',
        ]);

        $branding = Pos::transaction($request, function (stdClass $business) use ($request, $input) {
            $fields = [];
            if (array_key_exists('theme', $input)) {
                abort_unless(self::canCustomizeTheme($business), 403, 'Custom colors become available after activating a paid plan.');
                $fields['theme'] = $input['theme'] === null ? null : json_encode([
                    'mode' => $input['theme']['mode'],
                    'primary' => strtoupper($input['theme']['primary']),
                    'secondary' => strtoupper($input['theme']['secondary']),
                ], JSON_THROW_ON_ERROR);
            }
            if (array_key_exists('logo', $input)) {
                $fields['logo'] = $input['logo'] === null ? null : $this->verifiedLogo($input['logo']);
            }

            $old = self::forBusiness($business);
            if ($fields === []) {
                return $old;
            }

            DB::table('business_branding')->upsert([
                ['business_id' => $business->id] + $fields,
            ], ['business_id'], array_keys($fields));

            $updated = self::forBusiness($business);
            if ($old['logo'] !== $updated['logo'] || $old['theme'] !== $updated['theme']) {
                Pos::audit($request, 'branding.updated', $business->name, $business->id, null,
                    ['hasLogo' => $old['logo'] !== null, 'theme' => $old['theme']],
                    ['hasLogo' => $updated['logo'] !== null, 'theme' => $updated['theme']]);
            }
            return $updated;
        });

        return Pos::data($branding);
    }

    public static function forBusiness(stdClass $business): array
    {
        $branding = Pos::table('business_branding', $business->id)->first();
        $canCustomizeTheme = self::canCustomizeTheme($business);
        return [
            'logo' => $branding->logo ?? null,
            'theme' => $canCustomizeTheme && isset($branding->theme) ? json_decode($branding->theme, true, flags: JSON_THROW_ON_ERROR) : null,
            'canCustomizeTheme' => $canCustomizeTheme,
        ];
    }

    private static function canCustomizeTheme(stdClass $business): bool
    {
        return $business->status === 'active' && in_array(Access::subscriptionStatus($business), ['active', 'past_due'], true);
    }

    private function verifiedLogo(string $logo): string
    {
        [$header, $encoded] = array_pad(explode(',', $logo, 2), 2, '');
        $mimeType = match ($header) {
            'data:image/png;base64' => 'image/png',
            'data:image/jpeg;base64' => 'image/jpeg',
            'data:image/webp;base64' => 'image/webp',
            default => null,
        };
        $data = $mimeType ? base64_decode($encoded, true) : false;
        if ($data === false || $data === '' || base64_encode($data) !== $encoded) {
            Pos::issue('logo', 'Upload a valid PNG, JPEG, or WebP image.');
        }
        if (strlen($data) > self::MAX_LOGO_BYTES) {
            Pos::issue('logo', 'The logo must be 512 KB or smaller.');
        }

        $image = @getimagesizefromstring($data);
        $actualType = (new \finfo(FILEINFO_MIME_TYPE))->buffer($data);
        $complete = match ($mimeType) {
            'image/png' => str_ends_with($data, "\x00\x00\x00\x00IEND\xae\x42\x60\x82"),
            'image/jpeg' => str_ends_with($data, "\xFF\xD9"),
            'image/webp' => strlen($data) >= 12 && unpack('Vsize', substr($data, 4, 4))['size'] === strlen($data) - 8,
        };
        if (! $image || $image['mime'] !== $mimeType || $actualType !== $mimeType || ! $complete) {
            Pos::issue('logo', 'Upload a valid PNG, JPEG, or WebP image.');
        }
        if (min($image[0], $image[1]) < 1 || max($image[0], $image[1]) > self::MAX_LOGO_DIMENSION) {
            Pos::issue('logo', 'The logo must fit within 2048 × 2048 pixels.');
        }
        return $logo;
    }
}
