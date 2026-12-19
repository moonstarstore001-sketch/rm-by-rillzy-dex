const Auth = {
  KEY: 'rillzy_token',
  save(token, user) {
    localStorage.setItem(this.KEY, token);
    localStorage.setItem('rillzy_user', JSON.stringify(user));
  },
  logout() {
    localStorage.removeItem(this.KEY);
    localStorage.removeItem('rillzy_user');
  },
  token() { return localStorage.getItem(this.KEY); },
  user() { try { return JSON.parse(localStorage.getItem('rillzy_user')); } catch { return null; } },
  isLoggedIn() { return Boolean(this.token()); },
  headers() {
    const t = this.token();
    return t ? { Authorization: 'Bearer ' + t } : {};
  },
  async login(email, password, extra = {}) {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, ...extra })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    if (data.data.needTwofa) return data.data;
    this.save(data.data.token, data.data.user);
    return data.data;
  },
  async register(email, username, password, ref = null) {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, username, password, ref })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    this.save(data.data.token, data.data.user);
    return data.data;
  }
};
window.Auth = Auth;