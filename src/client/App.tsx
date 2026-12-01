import { useEffect, useState } from 'react';
import { Home } from './components/Home';
import { RoomPage } from './components/RoomPage';

const ROOM_PATH = /^\/r\/([A-Za-z0-9]{6})\/?$/;

function currentCode(): string | null {
  const m = location.pathname.match(ROOM_PATH);
  return m ? m[1].toUpperCase() : null;
}

export function navigate(path: string): void {
  history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function App() {
  const [code, setCode] = useState(currentCode);
  useEffect(() => {
    const onPop = () => setCode(currentCode());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return code ? <RoomPage key={code} code={code} /> : <Home />;
}
