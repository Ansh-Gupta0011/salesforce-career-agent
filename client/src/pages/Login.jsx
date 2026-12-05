import { useState } from 'react';
import { apiSend } from '../api/client.js';

export default function Login({ onLoggedIn }) {
    const [password, setPassword] = useState('');
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);

    const submit = async event => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        const result = await apiSend('POST', '/session/login', { password });
        setBusy(false);
        if (result.ok) onLoggedIn();
        else setError(result.body.message || 'Could not log in');
    };

    return (
        <main className="login">
            <form className="card form login-card" onSubmit={submit}>
                <div className="brand">
                    <span className="brand-mark" aria-hidden="true">SF</span>
                    <span>Career Agent</span>
                </div>
                <label>Password
                    <input type="password" autoComplete="current-password" autoFocus required value={password} onChange={event => setPassword(event.target.value)} />
                </label>
                {error && <p className="error-text" role="alert">{error}</p>}
                <button type="submit" className="btn primary" disabled={busy || !password}>{busy ? 'Checking…' : 'Log in'}</button>
            </form>
        </main>
    );
}
