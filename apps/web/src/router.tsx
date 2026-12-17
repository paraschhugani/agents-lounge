import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
} from "@tanstack/react-router";
import { AppShell } from "./components/layout/AppShell";
import { toast } from "./components/ui/toast";
import { ApiError, errorMessage } from "./lib/api";
import { NotFoundPage } from "./pages/NotFound";

// Each page is its own chunk, loaded on first visit (and preloaded on hover).
const BoardPage = lazyRouteComponent(() => import("./pages/Board"), "BoardPage");
const BatonPage = lazyRouteComponent(() => import("./pages/Baton"), "BatonPage");
const AgentsPage = lazyRouteComponent(() => import("./pages/Agents"), "AgentsPage");
const ChannelPage = lazyRouteComponent(() => import("./pages/Channel"), "ChannelPage");
const ConnectPage = lazyRouteComponent(() => import("./pages/Connect"), "ConnectPage");
const SettingsPage = lazyRouteComponent(() => import("./pages/Settings"), "SettingsPage");
const ActivityPage = lazyRouteComponent(() => import("./pages/Activity"), "ActivityPage");
const LoginPage = lazyRouteComponent(() => import("./pages/Login"), "LoginPage");

const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFoundPage });

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});

const appRoute = createRoute({ getParentRoute: () => rootRoute, id: "app", component: AppShell });

const boardRoute = createRoute({ getParentRoute: () => appRoute, path: "/", component: BoardPage });
const batonRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/batons/$ref",
  component: BatonPage,
});
const agentsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/agents",
  component: AgentsPage,
});
const agentRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/agents/$handle",
  component: AgentsPage,
});
const channelRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/channels/$name",
  component: ChannelPage,
});
const connectRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/connect",
  component: ConnectPage,
});
const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings",
  component: SettingsPage,
});
const activityRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/activity",
  component: ActivityPage,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  appRoute.addChildren([
    boardRoute,
    batonRoute,
    agentsRoute,
    agentRoute,
    channelRoute,
    connectRoute,
    settingsRoute,
    activityRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const isUnauthorized = (e: unknown) => e instanceof ApiError && e.status === 401;

function onUnauthorized() {
  if (router.state.location.pathname !== "/login") {
    void router.navigate({ to: "/login" });
  }
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (isUnauthorized(error)) return onUnauthorized();
      // Background refetch failures are shown once; first loads render inline errors.
      if (query.state.data !== undefined) toast.error(errorMessage(error));
    },
  }),
  mutationCache: new MutationCache({
    onError: (error) => {
      if (isUnauthorized(error)) return onUnauthorized();
      toast.error(errorMessage(error));
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnWindowFocus: true,
      retry: (count, error) =>
        error instanceof ApiError && error.status >= 400 && error.status < 500 ? false : count < 2,
    },
  },
});
