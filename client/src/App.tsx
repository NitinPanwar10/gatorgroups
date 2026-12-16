import { Link, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/Layout';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { DashboardPage } from './pages/DashboardPage';
import { CoursesPage } from './pages/CoursesPage';
import { CoursePage } from './pages/CoursePage';
import { GroupPage } from './pages/GroupPage';
import { MessagesPage } from './pages/MessagesPage';
import { EmptyState } from './components/ui';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/verify" element={<VerifyEmailPage />} />
      <Route path="/forgot" element={<ForgotPasswordPage />} />
      <Route element={<AppLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="courses" element={<CoursesPage />} />
        <Route path="courses/:code" element={<CoursePage />} />
        <Route path="groups/:id" element={<GroupPage />} />
        <Route path="messages" element={<MessagesPage />} />
        <Route path="messages/:id" element={<MessagesPage />} />
        <Route
          path="*"
          element={
            <EmptyState title="Page not found">
              <Link to="/" className="text-uf-blue hover:underline">
                Back to your dashboard
              </Link>
            </EmptyState>
          }
        />
      </Route>
    </Routes>
  );
}
