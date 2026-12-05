import { useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { apiGet, apiSend } from './api/client.js';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import JobsPage from './pages/JobsPage.jsx';
import JobDetails from './pages/JobDetails.jsx';
import Profile from './pages/Profile.jsx';
import ReadyToApply from './pages/ReadyToApply.jsx';
import Outreach from './pages/Outreach.jsx';
import Applications from './pages/Applications.jsx';
import SkillGaps from './pages/SkillGaps.jsx';
import Settings from './pages/Settings.jsx';
import ComingSoon from './pages/ComingSoon.jsx';

const NAV = [
    { path: '/', label: 'Dashboard', element: <Dashboard /> },
    { path: '/recommended', label: 'Recommended Jobs', element: <JobsPage mode="recommended" /> },
    { path: '/jobs', label: 'All Jobs', element: <JobsPage mode="all" /> },
    { path: '/ready-to-apply', label: 'Ready to Apply', element: <ReadyToApply /> },
    { path: '/outreach', label: 'HR Outreach', element: <Outreach /> },
    { path: '/applications', label: 'Application Tracker', element: <Applications /> },
    { path: '/skills', label: 'Skill Gap Analysis', element: <SkillGaps /> },
    { path: '/profile', label: 'Candidate Profile', element: <Profile /> },
    { path: '/settings', label: 'Settings', element: <Settings /> }
];

export default function App() {
    // null = checking; the login screen only appears when the server requires it (cloud).
    const [session, setSession] = useState(null);

    useEffect(() => {
        apiGet('/session/status').then(result => setSession(result.ok ? result.body : { loginRequired: false, loggedIn: true }));
        const onLogout = () => setSession(current => ({ ...(current || {}), loginRequired: true, loggedIn: false }));
        window.addEventListener('career-agent:login-required', onLogout);
        return () => window.removeEventListener('career-agent:login-required', onLogout);
    }, []);

    if (!session) return null;
    if (session.loginRequired && !session.loggedIn) {
        return <Login onLoggedIn={() => setSession({ loginRequired: true, loggedIn: true })} />;
    }

    const logout = async () => {
        await apiSend('POST', '/session/logout', {});
        setSession({ loginRequired: true, loggedIn: false });
    };

    return (
        <div className="shell">
            <aside className="sidebar">
                <div className="brand">
                    <span className="brand-mark" aria-hidden="true">SF</span>
                    <span>Career Agent</span>
                </div>
                <nav aria-label="Main">
                    {NAV.map(item => (
                        <NavLink
                            key={item.path}
                            to={item.path}
                            end={item.path === '/'}
                            className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                        >
                            {item.label}
                            {item.phase && <span className="nav-soon">soon</span>}
                        </NavLink>
                    ))}
                </nav>
                {session.loginRequired && <button type="button" className="btn logout" onClick={logout}>Log out</button>}
            </aside>

            <main className="content">
                <Routes>
                    {NAV.map(item => (
                        <Route
                            key={item.path}
                            path={item.path}
                            element={item.element || <ComingSoon title={item.label} phase={item.phase} />}
                        />
                    ))}
                    <Route path="/jobs/:id" element={<JobDetails />} />
                    <Route path="*" element={<ComingSoon title="Not found" />} />
                </Routes>
            </main>
        </div>
    );
}
