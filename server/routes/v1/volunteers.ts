import { Router, Response } from 'express';
import {
  AuthenticatedRequest,
  requireAuth,
  requireCapability,
  userHasCapability,
} from '../../middleware/auth';
import { createRateLimiter } from '../../middleware/rateLimit';
import {
  applyForOpportunity,
  createOpportunity,
  exportVolunteersCsv,
  getVolunteerAdminOverview,
  getVolunteerDashboard,
  getVolunteerProfileByUserId,
  listOpportunities,
  recordVolunteerAttendanceAction,
  registerVolunteer,
  reviewApplicationByCoordinator,
  reviewAttendanceByCoordinator,
  updateOpportunity,
  updateVolunteerProfile,
  updateVolunteerStatusByAdmin,
  VolunteerServiceError,
  withdrawApplication,
} from '../../services/volunteerService';

const router = Router();

const writeLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'volunteer_write',
});

function handleErr(res: Response, err: unknown, fallback: string) {
  if (err instanceof VolunteerServiceError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: fallback } });
}

// Public / Volunteer Opportunity Discovery (with search, category, date, pagination)
router.get('/opportunities', (req: AuthenticatedRequest, res) => {
  try {
    const isCoord = userHasCapability(req.user, 'volunteer_coordinator');
    const result = listOpportunities({
      location: typeof req.query.location === 'string' ? req.query.location : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      date: typeof req.query.date === 'string' ? req.query.date : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      includeAllStatuses: isCoord && req.query.all === 'true',
      includeCoordinatorContact: isCoord,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 12,
    });
    res.json(result);
  } catch (err) {
    handleErr(res, err, 'Unable to load volunteer opportunities.');
  }
});

// Authenticated Volunteer Profile & Dashboard
router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json({ profile: getVolunteerProfileByUserId(req.user!.id) });
  } catch (err) {
    handleErr(res, err, 'Unable to load volunteer profile.');
  }
});

router.get('/dashboard', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json(getVolunteerDashboard(req.user!.id));
  } catch (err) {
    handleErr(res, err, 'Unable to load volunteer dashboard.');
  }
});

router.post('/register', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const profile = registerVolunteer(req.user!.id, req.body ?? {});
    res.status(201).json({ profile });
  } catch (err) {
    handleErr(res, err, 'Unable to register volunteer profile.');
  }
});

router.patch('/profile', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const targetId = req.body?.profileId !== undefined ? Number(req.body.profileId) : null;
    const profile = updateVolunteerProfile(req.user!.id, targetId, req.body ?? {});
    res.json({ profile });
  } catch (err) {
    handleErr(res, err, 'Unable to update volunteer profile.');
  }
});

// Volunteer Applications
router.post('/opportunities/:id/apply', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const application = applyForOpportunity(req.user!.id, Number(req.params.id), req.body ?? {});
    res.status(201).json({ application });
  } catch (err) {
    handleErr(res, err, 'Unable to submit application.');
  }
});

router.post('/applications/:id/withdraw', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const application = withdrawApplication(req.user!.id, Number(req.params.id));
    res.json({ application });
  } catch (err) {
    handleErr(res, err, 'Unable to withdraw application.');
  }
});

// Volunteer Attendance Self Actions (check-in, check-out, submit hours/report — NEVER self-approve)
router.post('/assignments/:id/attendance', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const attendance = recordVolunteerAttendanceAction(
      req.user!.id,
      Number(req.params.id),
      req.body ?? {},
    );
    res.json({ attendance });
  } catch (err) {
    handleErr(res, err, 'Unable to record attendance.');
  }
});

// --- Coordinator & Super Admin Endpoints (Server-Side RBAC Protected) ---

router.get(
  '/admin/overview',
  requireCapability('volunteer_coordinator'),
  (req: AuthenticatedRequest, res) => {
    try {
      const overview = getVolunteerAdminOverview({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        district: typeof req.query.district === 'string' ? req.query.district : undefined,
        skill: typeof req.query.skill === 'string' ? req.query.skill : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      res.json(overview);
    } catch (err) {
      handleErr(res, err, 'Unable to load volunteer admin overview.');
    }
  },
);

router.patch(
  '/admin/volunteers/:id/status',
  requireCapability('volunteer_coordinator'),
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const profile = updateVolunteerStatusByAdmin(
        req.user!.id,
        Number(req.params.id),
        req.body?.status,
      );
      res.json({ profile });
    } catch (err) {
      handleErr(res, err, 'Unable to update volunteer status.');
    }
  },
);

router.post(
  '/admin/opportunities',
  requireCapability('volunteer_coordinator'),
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const opportunity = createOpportunity(req.user!.id, req.body ?? {});
      res.status(201).json({ opportunity });
    } catch (err) {
      handleErr(res, err, 'Unable to create volunteer opportunity.');
    }
  },
);

router.patch(
  '/admin/opportunities/:id',
  requireCapability('volunteer_coordinator'),
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const opportunity = updateOpportunity(req.user!.id, Number(req.params.id), req.body ?? {});
      res.json({ opportunity });
    } catch (err) {
      handleErr(res, err, 'Unable to update volunteer opportunity.');
    }
  },
);

router.post(
  '/admin/applications/:id/review',
  requireCapability('volunteer_coordinator'),
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const result = reviewApplicationByCoordinator(
        req.user!.id,
        Number(req.params.id),
        req.body ?? {},
      );
      res.json(result);
    } catch (err) {
      handleErr(res, err, 'Unable to review volunteer application.');
    }
  },
);

router.post(
  '/admin/attendance/:id/review',
  requireCapability('volunteer_coordinator'),
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const attendance = reviewAttendanceByCoordinator(
        req.user!.id,
        Number(req.params.id),
        req.body ?? {},
      );
      res.json({ attendance });
    } catch (err) {
      handleErr(res, err, 'Unable to review attendance hours.');
    }
  },
);

router.get(
  '/admin/export',
  requireCapability('volunteer_coordinator'),
  (_req: AuthenticatedRequest, res) => {
    try {
      const csv = exportVolunteersCsv();
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="volunteers-export.csv"');
      res.send(csv);
    } catch (err) {
      handleErr(res, err, 'Unable to export volunteer records.');
    }
  },
);

export default router;
