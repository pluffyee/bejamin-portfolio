export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return env.ADMIN_API.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};
