import { Router } from 'express';
import { AuthenticatedRequest, requireAuth } from '../../middleware/auth';
import {
  InputValidationError,
  parsePaginationParam,
  parsePositiveIntId,
} from '../../lib/validation';
import {
  getNotificationProviderStatus,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../services/operations/notificationService';

const router = Router();

router.get('/', requireAuth, (req: AuthenticatedRequest, res) => {
  const page = parsePaginationParam(req.query.page, 1, 1, 10_000);
  const limit = parsePaginationParam(req.query.limit, 20, 1, 50);
  const data = listUserNotifications(req.user!.id, page, limit);
  res.json({
    ...data,
    providers: getNotificationProviderStatus(),
  });
});

router.post('/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id, 'notification ID');
    const ok = markNotificationRead(req.user!.id, id);
    res.json({ updated: ok });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to update notification.' } });
  }
});

router.post('/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
  const count = markAllNotificationsRead(req.user!.id);
  res.json({ markedCount: count });
});

export default router;
