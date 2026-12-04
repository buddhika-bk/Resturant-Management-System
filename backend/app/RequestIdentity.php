<?php

namespace App;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

class RequestIdentity
{
    public function handle(Request $request, Closure $next): Response
    {
        $correlationId = (string) Str::uuid();
        $request->attributes->set('correlationId', $correlationId);
        $response = $next($request);
        $response->headers->set('X-Request-Id', $correlationId);
        return $response;
    }
}
