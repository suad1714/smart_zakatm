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
import { RamadanPlannerPage } from './pages/RamadanPlannerPage';
import { AssistantPage } from './pages/AssistantPage';
import { AdminOverviewPage } from './pages/AdminOverviewPage';
import { VolunteersPage } from './pages/VolunteersPage';
import { BloodDonationPage } from './pages/BloodDonationPage';

function AppRouter() {
  const { currentPath } = useApp();

  if (currentPath === '/' || currentPath === '') {
    return <LandingPage />;
  }
  if (currentPath === '/login' || currentPath === '/register') {
    return <AuthPage />;
  }
  if (currentPath === '/dashboard') {
    return <DashboardPage />;
  }
  if (currentPath === '/calculator') {
    return <CalculatorPage />;
  }
  if (currentPath === '/donate') {
    return <ChooseGivePage />;
  }
  if (currentPath === '/donate/campaigns') {
    return <CampaignsPage />;
  }
  if (currentPath === '/cases') {
    return <PatientCasesPage />;
  }
  if (currentPath === '/volunteers' || currentPath.startsWith('/volunteers/')) {
    return <VolunteersPage />;
  }
  if (currentPath === '/blood' || currentPath.startsWith('/blood/')) {
    return <BloodDonationPage />;
  }
  if (currentPath === '/pay') {
    return <DistributePayPage />;
  }
  if (currentPath.startsWith('/receipt/')) {
    const idStr = currentPath.replace('/receipt/', '').split('/')[0];
    const donationId = Number(idStr);
    return <ProofOfPaymentPage donationId={Number.isFinite(donationId) ? donationId : 0} />;
  }
  if (currentPath === '/history') {
    return <HistoryAutoPayPage />;
  }
  if (currentPath === '/planner/ramadan') {
    return <RamadanPlannerPage />;
  }
  if (currentPath === '/assistant') {
    return <AssistantPage />;
  }
  if (currentPath === '/admin') {
    return <AdminOverviewPage />;
  }

  return <LandingPage />;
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
