import React, { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider } from './context/AuthProvider.jsx';
import { useAuth } from './hooks/useAuth';
import { useOwnerRights } from './hooks/useOwnerRights';
import { TenantProvider, useTenant } from './context/TenantContext';
import { ToastProvider } from './context/ToastContext';
import { ConfirmProvider } from './context/ConfirmContext';
import { ThemeProvider } from './context/ThemeContext';
import AppLoadingScreen, { AppLoadingProvider } from './components/common/AppLoadingScreen';
import SessionRecovery from './components/auth/SessionRecovery';
import DesktopUpdateNotice from './components/sync/DesktopUpdateNotice';
import DesktopSessionGuard from './components/sync/DesktopSessionGuard';
import WebIdleGuard from './components/auth/WebIdleGuard';
import { documentTitle, searchInfo } from './components/layout/pageInfo.js';
const Layout = lazy(() => import('./components/layout/Layout'));
const HelpLauncher = lazy(() => import('./components/support/HelpLauncher'));
const Landing = lazy(() => import('./pages/Landing'));
const Downloads = lazy(() => import('./pages/Downloads'));
const DesktopGuide = lazy(() => import('./pages/DesktopGuide'));
const Support = lazy(() => import('./pages/Support'));
const Login = lazy(() => import('./pages/Login'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const POS = lazy(() => import('./pages/POS'));
const Catalog = lazy(() => import('./pages/Catalog'));
const Prices = lazy(() => import('./pages/Prices'));
const Bundles = lazy(() => import('./pages/Bundles'));
const Promotions = lazy(() => import('./pages/Promotions'));
const Bonus = lazy(() => import('./pages/Bonus'));
const LegacySales = lazy(() => import('./pages/LegacySales'));
const Inventory = lazy(() => import('./pages/Inventory'));
const WarehouseDocuments = lazy(() => import('./pages/WarehouseDocuments'));
const GoodsReceiving = lazy(() => import('./pages/GoodsReceiving'));
const Suppliers = lazy(() => import('./pages/Suppliers'));
const Payroll = lazy(() => import('./pages/Payroll'));
const MyPay = lazy(() => import('./pages/MyPay'));
const Stocktakes = lazy(() => import('./pages/Stocktakes'));
const InventoryAnalysis = lazy(() => import('./pages/InventoryAnalysis'));
const Sales = lazy(() => import('./pages/Sales'));
const Debts = lazy(() => import('./pages/Debts'));
const B2BTransactions = lazy(() => import('./pages/B2BTransactions'));
const Shifts = lazy(() => import('./pages/Shifts'));
const Reports = lazy(() => import('./pages/Reports'));
const Audit = lazy(() => import('./pages/Audit'));
const History = lazy(() => import('./pages/History'));
const Tenants = lazy(() => import('./pages/Tenants'));
const SellerProfileReviews = lazy(() => import('./pages/SellerProfileReviews'));
const MyTenants = lazy(() => import('./pages/MyTenants'));
const Employees = lazy(() => import('./pages/Employees'));
const PlatformAccounts = lazy(() => import('./pages/PlatformAccounts'));
const Services = lazy(() => import('./pages/Services'));
const Profile = lazy(() => import('./pages/Profile'));
const SetupAccount = lazy(() => import('./pages/SetupAccount'));
const AcceptTerms = lazy(() => import('./pages/AcceptTerms'));
const Documentation = lazy(() => import('./pages/Documentation'));
const PublicReceiptView = lazy(() => import('./pages/PublicReceiptView'));

function ProtectedRoute({ children }) {
  const { isAuthenticated, user, loading, sessionError } = useAuth();
  if (loading) return <AppLoadingScreen message="Xavfsiz sessiya tekshirilmoqda..." />;
  if (sessionError) return <SessionRecovery />;
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  if (user && user.terms_accepted === false) {
    return <Navigate to="/accept-terms" replace />;
  }
  return children;
}

function RoleProtectedRoute({ children, allowedRoles, allowedPermission, allowDeputy = false }) {
  const { role, isAuthenticated, user, loading, sessionError } = useAuth();
  // The owner's deputy (o‘rinbosar) opens the owner's pages of the shop they stand in for. Until
  // the open shop is known (the first render after sign-in), any shop they stand in for counts;
  // the server still answers each request for the shop the request names.
  const { isDeputy } = useOwnerRights();
  const { activeTenant, tenants } = useTenant();
  const deputyHere = isDeputy || (!activeTenant && role === 'staff' && tenants.some(row => row.is_deputy === true));
  if (loading) return <AppLoadingScreen message="Xavfsiz sessiya tekshirilmoqda..." />;
  if (sessionError) return <SessionRecovery />;
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  if (user && user.terms_accepted === false) {
    return <Navigate to="/accept-terms" replace />;
  }
  if (!allowedRoles.includes(role) && !(allowDeputy && deputyHere) && !(allowedPermission && (user?.permissions || []).includes(allowedPermission))) {
    return <Navigate to="/dashboard" replace />;
  }
  return children;
}

// The till, the catalogue and the other shop sections belong to a shop. The platform
// administrator has no shop of their own, so these addresses lead back to the control centre.
function ShopRoute({ children }) {
  const { isAdmin } = useAuth();
  return isAdmin ? <Navigate to="/dashboard" replace /> : children;
}

function SupportRoute() {
  const { isAuthenticated, loading, sessionError } = useAuth();
  if (loading) return <AppLoadingScreen message="Xavfsiz sessiya tekshirilmoqda..." />;
  if (sessionError) return <SessionRecovery />;
  if (isAuthenticated) {
    return (
      <ProtectedRoute>
        <Layout>
          <Support />
        </Layout>
      </ProtectedRoute>
    );
  }
  return <Support />;
}

function RoutePresentation() {
  const { pathname } = useLocation();
  const { isAdmin } = useAuth();
  useEffect(() => {
    document.title = documentTitle(pathname, isAdmin);
    // The page index.html serves for every address: search engines read these after rendering.
    const search = searchInfo(pathname);
    document.querySelector('meta[name="robots"]')?.setAttribute('content', search.indexed ? 'index, follow' : 'noindex, nofollow');
    let canonical = document.head.querySelector('link[rel="canonical"]');
    if (search.indexed) {
      if (!canonical) {
        canonical = document.createElement('link');
        canonical.rel = 'canonical';
        document.head.append(canonical);
      }
      canonical.href = search.canonical;
      document.querySelector('meta[name="description"]')?.setAttribute('content', search.description);
      document.querySelector('meta[property="og:url"]')?.setAttribute('content', search.canonical);
    } else {
      canonical?.remove();
    }
  }, [pathname, isAdmin]);
  // The help button is for people who ask. The administrator answers, from "Yordam: murojaatlar".
  if (pathname === '/' || pathname === '/desktop-guide' || isAdmin) return null;
  return <Suspense fallback={null}><HelpLauncher /></Suspense>;
}

function SessionUI({ children }) {
  const { sessionId, user, isAuthenticated } = useAuth();
  // Toasts and open confirmations can contain private names, amounts or drafts.
  return <ToastProvider key={`${sessionId}:${user?.id || 'guest'}`}><ConfirmProvider><DesktopUpdateNotice accountId={isAuthenticated ? user?.id : null} sessionId={sessionId} />{children}</ConfirmProvider></ToastProvider>;
}

export default function App() {
  return (
    <BrowserRouter useTransitions={false}>
      <ThemeProvider>
        <AppLoadingProvider>
        <AuthProvider>
          <DesktopSessionGuard />
          <WebIdleGuard />
          <TenantProvider>
            <SessionUI>
                <Suspense fallback={<AppLoadingScreen message="Sahifa yuklanmoqda..." />}>
                <Routes>
                <Route path="/" element={<Landing />} />
                <Route path="/download" element={<Downloads />} />
                <Route path="/desktop-guide" element={<DesktopGuide />} />
                <Route path="/login" element={<Login />} />
                <Route path="/support" element={<SupportRoute />} />
                <Route path="/setup-account" element={<SetupAccount />} />
                <Route path="/reset-password" element={<SetupAccount />} />
                <Route path="/accept-terms" element={<AcceptTerms />} />
                <Route path="/r/:token" element={<PublicReceiptView />} />
                <Route path="/receipt/:token" element={<PublicReceiptView />} />

                <Route
                  element={
                    <ProtectedRoute>
                      <Layout />
                    </ProtectedRoute>
                  }
                >
                  <Route path="dashboard" element={<Dashboard />} />
                  <Route path="accounts" element={<RoleProtectedRoute allowedRoles={['platform_admin']}><PlatformAccounts /></RoleProtectedRoute>} />
                  <Route path="pos" element={<ShopRoute><POS /></ShopRoute>} />
                  <Route path="catalog" element={<ShopRoute><Catalog /></ShopRoute>} />
                  <Route path="catalog/prices" element={<ShopRoute><Prices /></ShopRoute>} />
                  <Route path="catalog/bundles" element={<ShopRoute><Bundles /></ShopRoute>} />
                  <Route path="sales/promotions" element={<ShopRoute><Promotions /></ShopRoute>} />
                  <Route path="sales/bonus" element={<ShopRoute><Bonus /></ShopRoute>} />
                  <Route path="sales/archive" element={<ShopRoute><LegacySales /></ShopRoute>} />
                  <Route path="inventory" element={<ShopRoute><Inventory /></ShopRoute>} />
                  <Route path="inventory/transfers" element={<ShopRoute><Inventory /></ShopRoute>} />
                  <Route path="inventory/receiving" element={<ShopRoute><GoodsReceiving /></ShopRoute>} />
                  <Route path="inventory/receiving/:documentId" element={<ShopRoute><GoodsReceiving /></ShopRoute>} />
                  <Route path="inventory/documents" element={<ShopRoute><WarehouseDocuments /></ShopRoute>} />
                  <Route path="inventory/documents/new/:kind" element={<ShopRoute><WarehouseDocuments /></ShopRoute>} />
                  <Route path="inventory/documents/:documentId" element={<ShopRoute><WarehouseDocuments /></ShopRoute>} />
                  <Route path="inventory/stocktakes" element={<ShopRoute><Stocktakes /></ShopRoute>} />
                  <Route path="inventory/stocktakes/new" element={<ShopRoute><Stocktakes mode="new" /></ShopRoute>} />
                  <Route path="inventory/stocktakes/:documentId" element={<ShopRoute><Stocktakes /></ShopRoute>} />
                  <Route path="inventory/analysis" element={<ShopRoute><InventoryAnalysis /></ShopRoute>} />
                  <Route path="suppliers" element={<ShopRoute><Suppliers /></ShopRoute>} />
                  <Route path="payroll" element={<ShopRoute><Payroll /></ShopRoute>} />
                  <Route path="my-pay" element={<ShopRoute><MyPay /></ShopRoute>} />
                  <Route path="sales" element={<ShopRoute><Sales /></ShopRoute>} />
                  <Route path="debts" element={<ShopRoute><Debts /></ShopRoute>} />
                  <Route path="b2b" element={<ShopRoute><B2BTransactions /></ShopRoute>} />
                  <Route path="shifts" element={<ShopRoute><Shifts /></ShopRoute>} />
                  <Route path="reports" element={<ShopRoute><Reports /></ShopRoute>} />
                  <Route path="history" element={<RoleProtectedRoute allowedRoles={['owner', 'platform_admin']} allowDeputy><History /></RoleProtectedRoute>} />
                  <Route
                    path="tenants"
                    element={
                      <RoleProtectedRoute allowedRoles={['platform_admin']}>
                        <Tenants />
                      </RoleProtectedRoute>
                    }
                  />
                  <Route
                    path="seller-profiles/review"
                    element={
                      <RoleProtectedRoute allowedRoles={['platform_admin']}>
                        <SellerProfileReviews />
                      </RoleProtectedRoute>
                    }
                  />
                  <Route
                    path="my-tenants"
                    element={
                      <RoleProtectedRoute allowedRoles={['owner']}>
                        <MyTenants />
                      </RoleProtectedRoute>
                    }
                  />
                  <Route
                    path="employees"
                    element={
                      <RoleProtectedRoute allowedRoles={['owner', 'platform_admin']} allowDeputy>
                        <Employees />
                      </RoleProtectedRoute>
                    }
                  />
                  <Route
                    path="services"
                    element={
                      <RoleProtectedRoute allowedRoles={['owner', 'platform_admin']} allowedPermission="tenants.manage_settings" allowDeputy>
                        <Services />
                      </RoleProtectedRoute>
                    }
                  />
                  <Route
                    path="audit"
                    element={
                      <RoleProtectedRoute allowedRoles={['owner', 'platform_admin']} allowDeputy>
                        <Audit />
                      </RoleProtectedRoute>
                    }
                  />
                  <Route path="profile" element={<Profile />} />
                  <Route path="docs" element={<Documentation />} />
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
                </Suspense>
                <RoutePresentation />
          </SessionUI>
        </TenantProvider>
        </AuthProvider>
        </AppLoadingProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

