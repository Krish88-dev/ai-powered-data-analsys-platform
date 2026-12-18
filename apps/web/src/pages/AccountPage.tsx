import { useState, type FormEvent } from 'react';
import { LogOut, RefreshCw, Shield, UserCheck } from 'lucide-react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

export function AccountPage() {
  const { user, isAuthenticated, login, register, refreshTokens, logout } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'login') {
        await login(email, password);
        setNotice('Signed in with JWT access & rotating refresh token.');
      } else {
        await register(email, fullName, password);
        setNotice('Account registered and signed in.');
      }
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Authentication request failed.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRotateToken = async () => {
    setError(null);
    setNotice(null);
    try {
      await refreshTokens();
      setNotice('Refresh token rotated successfully.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Token rotation failed.');
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          User Account &amp; RBAC Security
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          JWT access tokens, rotating refresh tokens, and user-scoped dataset ownership.
        </p>
      </div>

      {error && <ErrorState title="Authentication Error" message={error} compact />}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs font-medium text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
          {notice}
        </div>
      )}

      {isAuthenticated && user ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <UserCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <div>
                <CardTitle>{user.full_name || user.fullName || user.email}</CardTitle>
                <CardDescription>{user.email}</CardDescription>
              </div>
            </div>
            <Badge variant="brand" className="uppercase">
              <Shield className="h-3 w-3" /> {user.role}
            </Badge>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleRotateToken()}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Rotate Refresh Token
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void logout()}
              leftIcon={<LogOut className="h-3.5 w-3.5" />}
            >
              Sign Out
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{mode === 'login' ? 'Sign In' : 'Create Account'}</CardTitle>
              <CardDescription>
                First registered account receives Administrator role; subsequent users default to
                Analyst.
              </CardDescription>
            </div>
            <div className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setMode('login')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  mode === 'login' ? 'bg-brand-600 text-white' : 'text-slate-500'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setMode('register')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  mode === 'register' ? 'bg-brand-600 text-white' : 'text-slate-500'
                }`}
              >
                Register
              </button>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="mb-1 block text-xs font-medium">Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Jane Doe"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-medium">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="analyst@company.com"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <Button type="submit" isLoading={isLoading} className="w-full">
                {mode === 'login' ? 'Sign In' : 'Create Account'}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

