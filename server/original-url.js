// Vercel's docs do not say whether a rewritten request keeps its own address, so
// vercel.json also passes the path along. Either form gives the same address here.
export function originalUrl(url) {
  const { pathname, searchParams } = new URL(`http://localhost${url}`);
  const parts = searchParams.getAll('__path');
  searchParams.delete('__path');
  const isRewritten = /^\/api(\/index(\.js)?)?\/?$/.test(pathname) && parts.length > 0;
  const path = isRewritten ? `/api/${parts.join('/')}` : pathname;
  const query = searchParams.toString();
  return query ? `${path}?${query}` : path;
}
