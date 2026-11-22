import { lazy, Suspense, useEffect, type ReactElement } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { Layout } from './components/Layout';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { CalculatorPage } from './pages/CalculatorPage';
import { ChooseGivePage } from './pages/ChooseGivePage';
import { CampaignsPage } from './pages/CampaignsPage';
import { PatientCasesPage } from './pages/PatientCasesPage';
import { DistributePayPage } from './pages/DistributePayPage';
import { ProofOfPaymentPage } from './pages/ProofOfPaymentPage';
import { HistoryAutoPayPage } from './pages/HistoryAutoPayPage';
import { AssistantPage } from './pages/AssistantPage';
import { PublicVerifyPage } from './pages/PublicVerifyPage';
import { NotFoundPage } from './pages/NotFoundPage';

// Route-level code splitting for heavier operational & administrative workspaces
const AdminOverviewPage = lazy(() =>
  import('./pages/AdminOverviewPage').then((m) => ({ default: m.AdminOverviewPage })),
);
const VolunteersPage = lazy(() =>
  import('./pages/VolunteersPage').then((m) => ({ default: m.VolunteersPage })),
);
const BloodDonationPage = lazy(() =>
  import('./pages/BloodDonationPage').then((m) => ({ default: m.BloodDonationPage })),
);
const RamadanPlannerPage = lazy(() =>
  import('./pages/RamadanPlannerPage').then((m) => ({ default: m.RamadanPlannerPage })),
);
const TransparencyPage = lazy(() =>
  import('./pages/TransparencyPage').then((m) => ({ default: m.TransparencyPage })),
);

function getRouteMeta(path: string): { title: string; description: string } {
  if (path === '/' || path === '') {
    return {
      title: 'Manobshetu (মানবসেতু) — Zakat, Volunteers & Blood Network',
      description:
        'Calculate Zakat accurately in BDT, fund hospital-verified patient bills, join verified volunteer missions, and connect with blood donors across Bangladesh.',
    };
  }
  if (path === '/calculator') {
    return {
      title: 'Smart Zakat Calculator (BDT & Vori) — Manobshetu',
      description:
        'Calculate your exact 2.5% Zakat obligation in BDT using gold and silver Nisab benchmarks, Vori/gram conversion, and immediate debt deductions.',
    };
  }
  if (path.startsWith('/transparency')) {
    return {
      title: 'Public Transparency & Impact Ledger — Manobshetu',
      description:
        'Inspect live database-verified Zakat and Sadaqah distributions, hospital allocations, volunteer service hours, and verifiable receipts.',
    };
  }
  if (path.startsWith('/verify')) {
    return {
      title: 'Verify Receipt, Volunteer ID or Certificate — Manobshetu',
      description:
        'Independently verify Manobshetu Zakat receipts, volunteer IDs, service certificates, and hospital blood requests with full privacy protection.',
    };
  }
  if (path.startsWith('/volunteers')) {
    return {
      title: 'Manobshetu Volunteer Network — Community Relief in Bangladesh',
      description:
        'Register as a verified volunteer, apply to district relief missions, track coordinator-approved hours, and earn verifiable certificates.',
    };
  }
  if (path.startsWith('/blood')) {
    return {
      title: 'Manobshetu Blood Donation Network — Consent-Safe Donors',
      description:
        'Find compatible blood donors across Bangladesh with privacy-first consent controls and 90-day donation interval safety guidance.',
    };
  }
  if (path === '/cases') {
    return {
      title: 'Hospital-Verified Patient Cases — Manobshetu',
      description:
        'Support anonymised, hospital-verified medical bills with direct institutional verification and Zakat eligibility tagging.',
    };
  }
  if (path === '/donate' || path === '/donate/campaigns') {
    return {
      title: 'Zakat & Sadaqah Giving Campaigns — Manobshetu',
      description:
        'Direct Zakat to scholar-approved eligible recipients or offer voluntary Sadaqah to verified humanitarian campaigns.',
    };
  }
  if (path === '/dashboard') {
    return {
      title: 'Member Dashboard — Manobshetu',
      description:
        'Track your Zakat calculations, verified receipts, Auto-Pay plans, volunteer hours, and blood donor availability.',
    };
  }
  if (path === '/admin') {
    return {
      title: 'Platform Command Center — Manobshetu Admin',
      description:
        'Administrative workspace for patient case verification, payment reconciliation, volunteer coordination, and blood network operations.',
    };
  }
  return {
    title: 'Manobshetu (মানবসেতু) — মানুষের জন্য, মানুষের পাশে',
    description:
      'Bangladesh humanitarian platform for transparent Zakat & hospital aid, verified volunteer missions, and consent-safe blood donation.',
  };
}

function RouteFallback() {
  return (
    <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62] animate-pulse">
      Loading workspace...
    </div>
  );
}

function AppRouter() {
  const { currentPath } = useApp();

  useEffect(() => {
    const meta = getRouteMeta(currentPath);
    document.title = meta.title;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) {
      descEl.setAttribute('content', meta.description);
    }
    let canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    const cleanPath = currentPath === '' ? '/' : currentPath;
    canonical.setAttribute('href', `${window.location.origin}${cleanPath}`);
  }, [currentPath]);

  let content: ReactElement;

  if (currentPath === '/' || currentPath === '') {
    content = <LandingPage />;
  } else if (currentPath === '/login' || currentPath === '/register') {
    content = <AuthPage />;
  } else if (currentPath === '/dashboard') {
    content = <DashboardPage />;
  } else if (currentPath === '/calculator') {
    content = <CalculatorPage />;
  } else if (currentPath === '/donate') {
    content = <ChooseGivePage />;
  } else if (currentPath === '/donate/campaigns') {
    content = <CampaignsPage />;
  } else if (currentPath === '/cases') {
    content = <PatientCasesPage />;
  } else if (currentPath === '/transparency') {
    content = <TransparencyPage />;
  } else if (currentPath === '/volunteers' || currentPath.startsWith('/volunteers/')) {
    content = <VolunteersPage />;
  } else if (currentPath === '/blood' || currentPath.startsWith('/blood/')) {
    content = <BloodDonationPage />;
  } else if (currentPath === '/verify' || currentPath.startsWith('/verify/')) {
    const rawCode = currentPath.startsWith('/verify/')
      ? decodeURIComponent(currentPath.slice('/verify/'.length).split('/')[0] || '')
      : '';
    content = <PublicVerifyPage initialCode={rawCode || undefined} />;
  } else if (currentPath === '/pay') {
    content = <DistributePayPage />;
  } else if (currentPath.startsWith('/receipt/')) {
    const idStr = currentPath.replace('/receipt/', '').split('/')[0];
    const donationId = Number(idStr);
    content = <ProofOfPaymentPage donationId={Number.isFinite(donationId) ? donationId : 0} />;
  } else if (currentPath === '/history') {
    content = <HistoryAutoPayPage />;
  } else if (currentPath === '/planner/ramadan') {
    content = <RamadanPlannerPage />;
  } else if (currentPath === '/assistant') {
    content = <AssistantPage />;
  } else if (currentPath === '/admin') {
    content = <AdminOverviewPage />;
  } else {
    content = <NotFoundPage />;
  }

  return <Suspense fallback={<RouteFallback />}>{content}</Suspense>;
}

export default function App() {
  return (
    <AppProvider>
      <Layout>
        <AppRouter />
      </Layout>
    </AppProvider>
  );
}
