const isolated = process.env.CDQ_ISOLATED_E2E === '1'
const backend = process.env.ADMIN_API_URL || (isolated ? 'http://127.0.0.1:4417' : 'http://127.0.0.1:4100')
export default {
  ...(isolated ? { distDir: '.next-e2e' } : {}),
  poweredByHeader: false,
  experimental: { cpus: 3 },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          {
            key: 'Content-Security-Policy',
            value:
              "default-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; script-src 'self' 'unsafe-inline'" +
              (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '') +
              "; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
          },
        ],
      },
    ]
  },
  async rewrites() {
    return [
      { source: '/look-login', destination: '/login' },
      { source: '/look-login/mfa', destination: '/login/mfa' },
      { source: '/api/v1/admin/:path*', destination: backend + '/api/v1/admin/:path*' },
    ]
  },
  async redirects() {
    return [
      { source: '/', destination: '/dashboard', permanent: false },
      { source: '/login', destination: '/look-login', permanent: false },
      { source: '/login/mfa', destination: '/look-login/mfa', permanent: false },
      { source: '/users/deletions', destination: '/users/deletion-approvals', permanent: false },
      { source: '/users/identity-merges', destination: '/users/merge-approvals', permanent: false },
    ]
  },
}
