// Provider and hooks: issuer state for any React tree. Hooks that read suspend until loaded.
export { IssuerProvider, type IssuerProviderProps } from "./hooks/context.tsx";
export {
  useIssue,
  useIssuer,
  useIssuerPath,
  useRecords,
  useSession,
  useSignIn,
  useSignOut,
  useStaffIssuances,
  useStaffRow,
  useStaffSession,
  useStaffSignIn,
  useStaffSignOut,
  type FormAction,
  type IssueFlow,
  type StaffIssuances,
} from "./hooks/issuer.ts";
export { LoadFailure, useCommand, useResource, useResourceSnapshot, useSlow, type Command } from "./hooks/async.ts";
export { navigate } from "./hooks/router.ts";

// Loading primitives: every wait is shown with one of these.
export {
  AsyncBoundary,
  LoadingRegion,
  PendingButton,
  Skeleton,
  Spinner,
  StaleNotice,
  StatusLine,
  useFocusHolder,
  type PendingButtonProps,
} from "./ui/loading.tsx";
export { Icon } from "./ui/icons.tsx";

// Pages and their parts.
export { Footer, Header, IssuerLayout, Link, NoticeStrip, PageBody, PageHead, ShellSkeleton } from "./pages/frame.tsx";
export { CategoryCard, CategoryGrid, Hero, Portal } from "./pages/portal.tsx";
export { BatchProgress, IssueButton, IssueButtonSkeleton, OfferingCard, OfferingCardSkeleton, StatusBadge } from "./pages/credentials.tsx";
export { SignIn } from "./pages/signin.tsx";
export { DepartmentPage, SetPage } from "./pages/issuing.tsx";
export { StaffConsole } from "./pages/staff.tsx";
export { IssuerRoutes, NotFound } from "./pages/routes.tsx";

// State and data access, for apps that build their own UI or tests that stand in for the server.
export { IssuerStore } from "./state/store.ts";
export { Resource, type Clock, type Polling, type ResourceSnapshot } from "./state/resource.ts";
export { type CredentialProgress, type IssuePhase } from "./state/issuing.ts";
export { createIssuerApi, type IssuerApi } from "./data/client.ts";
export { ApiFailure } from "./data/api.ts";
