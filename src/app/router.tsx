import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';

interface RouterContextValue {
  pathname: string;
  navigate: (to: string) => void;
}

const RouterContext = createContext<RouterContextValue | null>(null);

const BASE_URL = import.meta.env.BASE_URL;
const BASE_PATH = BASE_URL.endsWith('/') ? BASE_URL.slice(0, -1) : BASE_URL;

function toBrowserPath(path: string): string {
  if (BASE_PATH === '') return path;
  return path === '/' ? `${BASE_PATH}/` : `${BASE_PATH}${path}`;
}

function fromBrowserPath(path: string): string {
  if (BASE_PATH && (path === BASE_PATH || path === `${BASE_PATH}/`)) return '/';
  if (BASE_PATH && path.startsWith(`${BASE_PATH}/`)) return path.slice(BASE_PATH.length);
  return path;
}

function normalizePath(path: string): string {
  if (!path) return '/';
  const cleaned = path.split('?')[0].split('#')[0];
  if (cleaned.length > 1 && cleaned.endsWith('/')) {
    return cleaned.slice(0, -1);
  }
  return cleaned || '/';
}

export function RouterProvider({children}: {children: ReactNode}) {
  const [pathname, setPathname] = useState<string>(() =>
    normalizePath(fromBrowserPath(window.location.pathname)),
  );

  useEffect(() => {
    const handlePopState = () => {
      setPathname(normalizePath(fromBrowserPath(window.location.pathname)));
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((to: string) => {
    const nextPath = normalizePath(to);
    const browserPath = toBrowserPath(nextPath);
    if (browserPath !== window.location.pathname) {
      window.history.pushState({}, '', browserPath);
      setPathname(nextPath);
      window.scrollTo({top: 0, behavior: 'auto'});
    }
  }, []);

  return (
    <RouterContext.Provider value={{pathname, navigate}}>
      {children}
    </RouterContext.Provider>
  );
}

export function useRouter(): RouterContextValue {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new Error('useRouter must be used inside RouterProvider');
  }
  return ctx;
}

interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
  children: ReactNode;
}

export function Link({to, onClick, children, ...rest}: LinkProps) {
  const {navigate} = useRouter();

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (onClick) {
      onClick(event);
    }
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    navigate(to);
  };

  return (
    <a href={toBrowserPath(to)} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
