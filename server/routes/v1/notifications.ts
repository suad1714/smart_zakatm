import { Router } from 'express';
import { AuthenticatedRequest, requireAuth } from '../../middleware/auth';
import {
  getNotificationProviderStatus,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../services/operations/notificationService';

const router = Router();

router.get('/', requireAuth, (req: AuthenticatedRequest, res) => {
  const page = req.query.page ? Number(req.query.page) : 1;
  const limit = req.query.limit ? Number(req.query.limit) : 20;
  const data = listUserNotifications(req.user!.id, page, limit);
  res.json({
    ...data,
    providers: getNotificationProviderStatus(),
  });
});

router.post('/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
  const ok = markNotificationRead(req.user!.id, Number(req.params.id));
  res.json({ updated: ok });
});

router.post('/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
  const count = markAllNotificationsRead(req.user!.id);
  res.json({ markedCount: count });
});

export default router;
