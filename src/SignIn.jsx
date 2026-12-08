import React, {useEffect, useState} from 'react';
import {LockKeyhole, UserRound} from 'lucide-react';
import {authRequest} from './admin-api.js';
import './sign-in.css';

export default function SignIn({onSuccess}) {
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    document.title = 'Sign in | Vynex SFA';
  }, []);

  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSending(true);
    setError('');
    try {
      const user = await authRequest('/login', 'POST', {
        login: fields.get('login'), password: fields.get('password'),
      });
      onSuccess(user);
    } catch (problem) {
      setError(problem.message);
      setSending(false);
    }
  }

  return <main className="sign-in">
    <div className="sign-in-card">
      <section className="sign-in-intro" aria-labelledby="sign-in-welcome">
        <h1 id="sign-in-welcome">Welcom to Vynex SFA</h1>
        <div className="sign-in-streaks" aria-hidden="true">
          <span/><span/><span/><span/><span/><span/>
        </div>
      </section>
      <form className="sign-in-form" onSubmit={submit} aria-labelledby="sign-in-title">
        <h2 id="sign-in-title">User login</h2>
        <label className="sign-in-field">
          <span>Email or user name</span>
          <span className="sign-in-input"><UserRound size={17} aria-hidden="true"/>
            <input name="login" autoComplete="username" required/>
          </span>
        </label>
        <label className="sign-in-field">
          <span>Password</span>
          <span className="sign-in-input"><LockKeyhole size={16} aria-hidden="true"/>
            <input name="password" type="password" autoComplete="current-password" required/>
          </span>
        </label>
        {error && <p className="sign-in-error" role="alert">{error}</p>}
        <button className="sign-in-submit" type="submit" disabled={sending}>
          {sending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  </main>;
}
