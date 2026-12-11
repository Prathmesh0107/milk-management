import React from 'react'; import ReactDOM from 'react-dom/client'; import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import './index.css'; import './lib/i18n'; import { AuthProvider, useAuth } from './lib/auth';
import Layout from './components/Layout'; import Login from './pages/Login'; import Onboarding from './pages/Onboarding';
import Customers from './pages/Customers'; import Products from './pages/Products'; import Stock from './pages/Stock';
import Dashboard from './pages/Dashboard'; import DemoData from './pages/DemoData'; import Deliveries from './pages/Deliveries'; import Messages from './pages/Messages'; import Reports from './pages/Reports'; import CustomerAccount from './pages/CustomerAccount';
function Gate() {
  const { session, loading, businessId, role } = useAuth();
  if (loading) return <p className="p-6">Loading…</p>;
  if (!session) return <Login />;
  if (!businessId) return <Onboarding />;
  return (<Routes><Route element={<Layout />}><Route path="/dashboard" element={<Dashboard />} /><Route path="/demo" element={<DemoData />} /><Route path="/deliveries" element={<Deliveries />} /><Route path="/customers" element={<Customers />} /><Route path="/products" element={<Products />} /><Route path="/stock" element={<Stock />} /><Route path="/whatsapp" element={<Messages />} />{role !== 'worker' && <Route path="/reports" element={<Reports />} />}{role !== 'worker' && <Route path="/reports/:customerId" element={<CustomerAccount />} />}
    <Route path="*" element={<Navigate to={role === 'worker' ? '/deliveries' : '/dashboard'} replace />} /></Route></Routes>);
}
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><BrowserRouter><AuthProvider><Gate /></AuthProvider></BrowserRouter></React.StrictMode>);
