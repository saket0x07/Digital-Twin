import type { NextRequest } from 'next/server';

const apiOrigin = (process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

async function forward(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const target = `${apiOrigin}/api/${path.join('/')}${req.nextUrl.search}`;
  const headers = new Headers();
  const auth = req.headers.get('authorization');
  const contentType = req.headers.get('content-type');
  const forwardedFor = req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip');
  if (auth) headers.set('authorization', auth);
  if (contentType) headers.set('content-type', contentType);
  if (forwardedFor) headers.set('x-forwarded-for', forwardedFor);

  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
  const upstream = await fetch(target, {
    method: req.method,
    headers,
    body,
    signal: AbortSignal.timeout(120_000),
  });

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') || 'application/json',
    },
  });
}

export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
