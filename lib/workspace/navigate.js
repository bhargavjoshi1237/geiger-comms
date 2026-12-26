const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || "";

// Changes the address without a trip to the server: every workspace screen is already in the browser and loads its own data.
export function showPath(path, { replace = false } = {}) {
  const href = `${BASE_PATH}${path}`;
  const { pathname, search } = window.location;
  if (href === `${pathname}${search}`) return;
  if (replace) window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
}

const projectOf = (pathname) => /^\/project\/([^/?#]+)/.exec(pathname)?.[1] || null;

// Opens an app path: in place when it belongs to the open project, through the router otherwise.
export function openPath(router, path) {
  const here = window.location.pathname;
  const open = projectOf(here.startsWith(BASE_PATH) ? here.slice(BASE_PATH.length) : here);
  if (open && projectOf(path) === open) showPath(path);
  else router.push(path, { scroll: false });
}

// onClick for a link to a workspace screen: plain clicks open in place, new-tab clicks keep the browser's behaviour.
export function followPath(event, router, path) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openPath(router, path);
}
