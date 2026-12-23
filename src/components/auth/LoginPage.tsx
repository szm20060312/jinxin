import { useState, type FormEvent } from 'react';
import { useAuth } from '../../hooks/useAuth';

export function LoginPage() {
  const { login } = useAuth();
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  const enter = (event: FormEvent) => {
    event.preventDefault();
    const result = login(name);
    if (!result.success) setError(result.error);
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-logo">
          <img src={import.meta.env.BASE_URL + 'img/seal-stamp-hy.webp'} alt="晋信印章"
            className="seal-stamp-img seal-stamp-img--lg" style={{ margin: '0 auto 12px' }} />
          <h1>晋·信</h1>
          <p className="text-muted">晋商票号模拟经营</p>
        </div>
        <form onSubmit={enter} className="login-form">
          <div className="form-group">
            <label className="form-label" htmlFor="player-name">大掌柜名号</label>
            <input id="player-name" className="form-input" value={name}
              onChange={event => setName(event.target.value)} placeholder="请输入您的名号"
              maxLength={12} autoFocus />
          </div>
          <p className="text-muted">进度保存在当前浏览器。更换设备时可导出存档，再使用相同名号导入。</p>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="btn btn--primary btn--block btn--lg" type="submit">进入票号</button>
        </form>
      </div>
    </div>
  );
}
