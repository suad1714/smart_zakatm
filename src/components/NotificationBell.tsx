import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { AppNotification } from '../domain/types';
import { apiRequest } from '../services/api';
import { useApp } from '../context/AppContext';

export function NotificationBell() {
  const { user, language, navigate } = useApp();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await apiRequest<{
        notifications: AppNotification[];
        unreadCount: number;
      }>('/api/v1/notifications?limit=15');
      setNotifications(res.notifications);
      setUnreadCount(res.unreadCount);
    } catch {
      // Ignore quietly if backend not reachable
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      loadNotifications();
    } else {
      setNotifications([]);
      setUnreadCount(0);
    }
  }, [user, loadNotifications]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  if (!user) return null;

  const handleOpenToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) loadNotifications();
  };

  const handleMarkRead = async (n: AppNotification) => {
    if (n.status === 'unread') {
      try {
        await apiRequest(`/api/v1/notifications/${n.id}/read`, { method: 'POST' });
        setNotifications((prev) =>
          prev.map((item) => (item.id === n.id ? { ...item, status: 'read' } : item)),
        );
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch {
        // ignore
      }
    }
    setOpen(false);
    if (n.linkPath) navigate(n.linkPath);
  };

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/v1/notifications/read-all', { method: 'POST' });
      setNotifications((prev) => prev.map((item) => ({ ...item, status: 'read' })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleOpenToggle}
        aria-label={language === 'bn' ? 'বিজ্ঞপ্তি দেখুন' : 'View notifications'}
        aria-expanded={open}
        className="relative p-2 rounded-xl border border-[#DDD8CC] bg-white text-[#1D2B24] hover:bg-[#F1EEE6] transition-colors cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#3E5F4D] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label="In-app notifications"
          className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-[#E6E2D8] rounded-2xl shadow-lg z-50 overflow-hidden"
        >
          <div className="px-4 py-3 bg-[#F4EBDD]/70 border-b border-[#E6E2D8] flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold text-[#1D2B24]">
                {language === 'bn' ? 'বিজ্ঞপ্তি' : 'Notifications'}
              </p>
              <p className="text-[11px] text-[#5C6B62]">
                {language === 'bn'
                  ? 'ইন-অ্যাপ বিজ্ঞপ্তি সক্রিয় (SMS/ইমেইল কনফিগারযোগ্য)'
                  : 'In-app notifications active (SMS/email configurable)'}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#3E5F4D] hover:underline cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                {language === 'bn' ? 'সব পঠিত' : 'Mark all read'}
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-[#EFECE4]">
            {loading && notifications.length === 0 ? (
              <p className="p-4 text-xs text-[#5C6B62]">
                {language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'}
              </p>
            ) : notifications.length === 0 ? (
              <p className="p-5 text-xs text-[#5C6B62] text-center">
                {language === 'bn' ? 'কোনো নতুন বিজ্ঞপ্তি নেই।' : 'No notifications yet.'}
              </p>
            ) : (
              notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => handleMarkRead(n)}
                  className={`w-full text-left px-4 py-3 hover:bg-[#FAF8F4] transition-colors cursor-pointer ${
                    n.status === 'unread' ? 'bg-[#AFC8B4]/15' : 'bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-[#1D2B24]">{n.title}</p>
                    {n.status === 'unread' && (
                      <span className="w-2 h-2 rounded-full bg-[#3E5F4D] shrink-0 mt-1" />
                    )}
                  </div>
                  <p className="text-xs text-[#55645C] mt-1 leading-relaxed">{n.message}</p>
                  <p className="text-[10px] text-[#7A8880] mt-1.5 uppercase tracking-wide">
                    {n.category} · {new Date(n.createdAt).toLocaleDateString()}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
