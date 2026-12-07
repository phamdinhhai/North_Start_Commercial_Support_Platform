import { useState } from 'react';
import { useSession } from '@/providers/north-start';

export function useSessionActions() {
  const { refresh, logout } = useSession();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function run(action: 'refresh' | 'logout') {
    setPending(true);
    setError('');
    try {
      await (action === 'logout' ? logout() : refresh());
    } catch {
      setError(action === 'logout'
        ? 'Chưa thể xác nhận đã đăng xuất. Hãy thử lại.'
        : 'Chưa thể kiểm tra phiên đăng nhập. Hãy thử lại.');
    } finally {
      setPending(false);
    }
  }

  return { pending, error, run };
}
