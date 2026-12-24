import type { RouteObject } from "react-router-dom";

import { ProtectedRoute } from "./ProtectedRoute";
import { OAuthConsentPage } from "../pages/OAuthConsentPage";
import { AdminRoute } from "./AdminRoute";
import { IndexRoute } from "./IndexRoute";
import { LoginPage } from "../pages/LoginPage";
import { NotFoundPage } from "../pages/NotFoundPage";
import { RegisterPage } from "../pages/RegisterPage";
import { DashboardPage } from "../pages/DashboardPage";
import { CampaignDesktopPage } from "../pages/CampaignDesktopPage";
import { AcceptInvitePage } from "../pages/AcceptInvitePage";
import { AdminUsersPage } from "../pages/AdminUsersPage";
import { ForgotPasswordPage } from "../pages/ForgotPasswordPage";
import { ResetPasswordPage } from "../pages/ResetPasswordPage";
import { AccountPage } from "../pages/AccountPage";
import { ConfirmEmailPage } from "../pages/ConfirmEmailPage";

export const routes: RouteObject[] = [
  {
    // LoginPage for a signed-out visitor, straight to the dashboard for a
    // signed-in one — see IndexRoute.
    path: "/",
    element: <IndexRoute />,
  },
  {
    path: "/login",
    element: <LoginPage />,
  },
  {
    path: "/register",
    element: <RegisterPage />,
  },
  {
    // Invite-only registration: the token identifies which invite is being
    // accepted. Outside ProtectedRoute — must render for logged-out
    // visitors, same reasoning as /invites/:token below.
    path: "/register/:token",
    element: <RegisterPage />,
  },
  {
    // Outside ProtectedRoute — must render for logged-out visitors so they
    // can preview the invite before authenticating. New links carry the
    // token in the fragment (`/invites#<token>`, see lib/linkToken.ts); the
    // :token form serves links sent before that.
    path: "/invites",
    element: <AcceptInvitePage />,
  },
  {
    path: "/invites/:token",
    element: <AcceptInvitePage />,
  },
  {
    path: "/forgot-password",
    element: <ForgotPasswordPage />,
  },
  {
    // Outside ProtectedRoute — a locked-out user reaching this link is by
    // definition not authenticated.
    path: "/reset-password",
    element: <ResetPasswordPage />,
  },
  {
    path: "/reset-password/:token",
    element: <ResetPasswordPage />,
  },
  {
    // Outside ProtectedRoute — confirming invalidates every session issued
    // before the change, so whoever follows this link is often signed out.
    path: "/confirm-email",
    element: <ConfirmEmailPage />,
  },
  {
    path: "/confirm-email/:token",
    element: <ConfirmEmailPage />,
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        path: "/dashboard",
        element: <DashboardPage />,
      },
      {
        path: "/campaigns/:id",
        element: <CampaignDesktopPage />,
      },
      {
        // Inside ProtectedRoute on purpose: a logged-out visitor arriving from
        // an AI client's authorization redirect is bounced to /login?next=…
        // and lands back here afterwards, so the OAuth flow reuses the whole
        // existing login path rather than growing one of its own.
        path: "/oauth/consent",
        element: <OAuthConsentPage />,
      },
      {
        path: "/account",
        element: <AccountPage />,
      },
    ],
  },
  {
    element: <AdminRoute />,
    children: [
      {
        path: "/admin/users",
        element: <AdminUsersPage />,
      },
    ],
  },
  {
    path: "*",
    element: <NotFoundPage />,
  },
];
