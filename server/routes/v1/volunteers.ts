import { Router, Response } from 'express';
import {
  AuthenticatedRequest,
  requireAuth,
  requireCapability,
  userHasCapability,
} from '../../middleware/auth';
import { createRateLimiter } from '../../middleware/rateLimit';
import {
  InputValidationError,
  parseFiniteNumber,
  parsePaginationParam,
  parsePositiveIntId,
} from '../../lib/validation';
import {
  applyForOpportunity,
  createOpportunity,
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
} from '../../services/community/volunteerService';
import {
  addMemberToVolunteerTeam,
  createVolunteerCategory,
  createVolunteerTeam,
  generateAttendanceQrToken,
  issueVolunteerCertificate,
  listActiveAttendanceTokens,
  listVolunteerCategories,
  listVolunteerCertificates,
  listVolunteerTeams,
  OperationsServiceError,
  redeemAttendanceQrToken,
  removeMemberFromVolunteerTeam,
  toggleVolunteerCategory,
} from '../../services/operations/operationsService';
import {
  generateVolunteerCertificatePdf,
  generateVolunteerHoursCsvReport,
  generateVolunteerIdCardPdf,
  generateVolunteerReportPdf,
} from '../../services/operations/reportService';
import { getDb } from '../../db/sqlite/client';

const router = Router();

const writeLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'volunteer_write',
});

function handleErr(res: Response, err: unknown, fallback: string) {
  if (err instanceof InputValidationError) {
    res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
    return;
  }
  if (err instanceof VolunteerServiceError || err instanceof OperationsServiceError) {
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
      page: parsePaginationParam(req.query.page, 1, 1, 10_000),
      limit: parsePaginationParam(req.query.limit, 12, 1, 50),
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
    const targetId =
      req.body?.profileId !== undefined && req.body?.profileId !== null && req.body?.profileId !== ''
        ? parsePositiveIntId(req.body.profileId, 'volunteer profile ID')
        : null;
    const profile = updateVolunteerProfile(req.user!.id, targetId, req.body ?? {});
    res.json({ profile });
  } catch (err) {
    handleErr(res, err, 'Unable to update volunteer profile.');
  }
});

// Volunteer Applications
router.post('/opportunities/:id/apply', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const oppId = parsePositiveIntId(req.params.id, 'opportunity ID');
    const application = applyForOpportunity(req.user!.id, oppId, req.body ?? {});
    res.status(201).json({ application });
  } catch (err) {
    handleErr(res, err, 'Unable to submit application.');
  }
});

router.post('/applications/:id/withdraw', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const appId = parsePositiveIntId(req.params.id, 'application ID');
    const application = withdrawApplication(req.user!.id, appId);
    res.json({ application });
  } catch (err) {
    handleErr(res, err, 'Unable to withdraw application.');
  }
});

// Volunteer Attendance Self Actions (check-in, check-out, submit hours/report — NEVER self-approve)
router.post('/assignments/:id/attendance', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const assignmentId = parsePositiveIntId(req.params.id, 'assignment ID');
    const attendance = recordVolunteerAttendanceAction(
      req.user!.id,
      assignmentId,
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
        page: parsePaginationParam(req.query.page, 1, 1, 10_000),
        limit: parsePaginationParam(req.query.limit, 20, 1, 50),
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
      const volunteerId = parsePositiveIntId(req.params.id, 'volunteer ID');
      const profile = updateVolunteerStatusByAdmin(
        req.user!.id,
        volunteerId,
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
      const oppId = parsePositiveIntId(req.params.id, 'opportunity ID');
      const opportunity = updateOpportunity(req.user!.id, oppId, req.body ?? {});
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
      const appId = parsePositiveIntId(req.params.id, 'application ID');
      const result = reviewApplicationByCoordinator(
        req.user!.id,
        appId,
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
      const attendanceId = parsePositiveIntId(req.params.id, 'attendance ID');
      const attendance = reviewAttendanceByCoordinator(
        req.user!.id,
        attendanceId,
        req.body ?? {},
      );
      res.json({ attendance });
    } catch (err) {
      handleErr(res, err, 'Unable to review attendance hours.');
    }
  },
);

// Public & Admin Volunteer Categories
router.get('/categories', (req: AuthenticatedRequest, res) => {
  try {
    const isCoord = userHasCapability(req.user, 'volunteer_coordinator');
    res.json({ categories: listVolunteerCategories(isCoord && req.query.all === 'true') });
  } catch (err) {
    handleErr(res, err, 'Unable to load volunteer categories.');
  }
});

router.post('/admin/categories', requireCapability('volunteer_coordinator'), writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const category = createVolunteerCategory(req.user!.id, req.body ?? {});
    res.status(201).json({ category });
  } catch (err) {
    handleErr(res, err, 'Unable to create volunteer category.');
  }
});

router.patch('/admin/categories/:id', requireCapability('volunteer_coordinator'), writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const categoryId = parsePositiveIntId(req.params.id, 'category ID');
    const category = toggleVolunteerCategory(req.user!.id, categoryId, Boolean(req.body?.isActive));
    res.json({ category });
  } catch (err) {
    handleErr(res, err, 'Unable to update volunteer category.');
  }
});

// Volunteer Teams
router.get('/teams', requireAuth, (_req, res) => {
  try {
    res.json({ teams: listVolunteerTeams() });
  } catch (err) {
    handleErr(res, err, 'Unable to load volunteer teams.');
  }
});

router.post('/admin/teams', requireCapability('volunteer_coordinator'), writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const team = createVolunteerTeam(req.user!.id, req.body ?? {});
    res.status(201).json({ team });
  } catch (err) {
    handleErr(res, err, 'Unable to create volunteer team.');
  }
});

router.post('/admin/teams/:id/members', requireCapability('volunteer_coordinator'), writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const teamId = parsePositiveIntId(req.params.id, 'team ID');
    const volunteerId = parsePositiveIntId(req.body?.volunteerId, 'volunteer ID');
    const team = addMemberToVolunteerTeam(
      req.user!.id,
      teamId,
      volunteerId,
      typeof req.body?.roleTitle === 'string' ? req.body.roleTitle : 'Member',
    );
    res.json({ team });
  } catch (err) {
    handleErr(res, err, 'Unable to add volunteer to team.');
  }
});

router.delete('/admin/teams/:id/members/:volunteerId', requireCapability('volunteer_coordinator'), writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const teamId = parsePositiveIntId(req.params.id, 'team ID');
    const volunteerId = parsePositiveIntId(req.params.volunteerId, 'volunteer ID');
    const team = removeMemberFromVolunteerTeam(req.user!.id, teamId, volunteerId);
    res.json({ team });
  } catch (err) {
    handleErr(res, err, 'Unable to remove volunteer from team.');
  }
});

// QR Attendance Generation (Coordinator) & Redemption (Assigned Volunteer)
router.get('/admin/qr-tokens', requireCapability('volunteer_coordinator'), (_req, res) => {
  try {
    res.json({ tokens: listActiveAttendanceTokens() });
  } catch (err) {
    handleErr(res, err, 'Unable to load active QR attendance tokens.');
  }
});

router.post('/admin/opportunities/:id/qr-token', requireCapability('volunteer_coordinator'), writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const oppId = parsePositiveIntId(req.params.id, 'opportunity ID');
    const actionType = req.body?.actionType === 'check_out' ? 'check_out' : 'check_in';
    const ttlMinutes = parseFiniteNumber(req.body?.ttlMinutes, 'QR TTL minutes', {
      min: 5,
      max: 1440,
      defaultValue: 120,
    });
    const token = generateAttendanceQrToken(req.user!.id, oppId, actionType, ttlMinutes);
    res.status(201).json({ token });
  } catch (err) {
    handleErr(res, err, 'Unable to generate attendance QR token.');
  }
});

router.post('/attendance/qr-redeem', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const attendance = redeemAttendanceQrToken(req.user!.id, String(req.body?.tokenCode ?? ''));
    res.json({ attendance });
  } catch (err) {
    handleErr(res, err, 'Unable to redeem attendance QR code.');
  }
});

// Volunteer Digital ID Card PDF & Verified Certificates
router.get('/id-card/pdf', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const profile = getVolunteerProfileByUserId(req.user!.id);
    if (!profile || profile.status !== 'approved') {
      res.status(403).json({
        error: { code: 'NOT_APPROVED', message: 'Digital Volunteer ID is available only for approved volunteers.' },
      });
      return;
    }
    const pdf = await generateVolunteerIdCardPdf(profile.id);
    if (!pdf) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Volunteer ID card unavailable.' } });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Volunteer-ID-${profile.volunteerCode}.pdf"`);
    res.send(pdf);
  } catch (err) {
    handleErr(res, err, 'Unable to generate Digital Volunteer ID PDF.');
  }
});

router.get('/certificates/mine', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const profile = getVolunteerProfileByUserId(req.user!.id);
    res.json({ certificates: profile ? listVolunteerCertificates(profile.id) : [] });
  } catch (err) {
    handleErr(res, err, 'Unable to load your certificates.');
  }
});

router.get('/certificates/:id/pdf', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const certId = parsePositiveIntId(req.params.id, 'certificate ID');
    const db = getDb();
    const row = db
      .prepare(
        `SELECT vc.id, vc.certificate_code, vp.user_id
         FROM volunteer_certificates vc
         JOIN volunteer_profiles vp ON vp.id = vc.volunteer_id
         WHERE vc.id = ? AND vc.status = 'active'`,
      )
      .get(certId) as { id: number; certificate_code: string; user_id: number } | undefined;

    if (!row) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Certificate not found.' } });
      return;
    }
    const isCoord = userHasCapability(req.user, 'volunteer_coordinator');
    if (row.user_id !== req.user!.id && !isCoord) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You cannot access another volunteer certificate.' } });
      return;
    }
    const pdf = await generateVolunteerCertificatePdf(certId);
    if (!pdf) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Certificate PDF unavailable.' } });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Certificate-${row.certificate_code}.pdf"`);
    res.send(pdf);
  } catch (err) {
    handleErr(res, err, 'Unable to generate Certificate PDF.');
  }
});

router.get('/admin/certificates', requireCapability('volunteer_coordinator'), (_req, res) => {
  try {
    res.json({ certificates: listVolunteerCertificates() });
  } catch (err) {
    handleErr(res, err, 'Unable to load volunteer certificates.');
  }
});

router.post('/admin/certificates', requireCapability('volunteer_coordinator'), writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const certificate = issueVolunteerCertificate(req.user!.id, req.body ?? {});
    res.status(201).json({ certificate });
  } catch (err) {
    handleErr(res, err, 'Unable to issue volunteer certificate.');
  }
});

// Proper Executive Reports (Structured Excel CSV + Branded A4 PDF)
const sendVolunteerCsvReport = (req: AuthenticatedRequest, res: Response) => {
  try {
    const csv = generateVolunteerHoursCsvReport(req.user?.name || 'Volunteer Coordinator');
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Volunteer-Hours-Report-${dateTag}.csv"`);
    res.send(csv);
  } catch (err) {
    handleErr(res, err, 'Unable to export volunteer report.');
  }
};

router.get('/admin/export', requireCapability('volunteer_coordinator'), sendVolunteerCsvReport);
router.get('/admin/export-hours', requireCapability('volunteer_coordinator'), sendVolunteerCsvReport);

router.get('/admin/export-report.pdf', requireCapability('volunteer_coordinator'), async (req: AuthenticatedRequest, res) => {
  try {
    const pdf = await generateVolunteerReportPdf(req.user?.name || 'Volunteer Coordinator');
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Volunteer-Report-${dateTag}.pdf"`);
    res.send(pdf);
  } catch (err) {
    handleErr(res, err, 'Unable to generate Volunteer PDF report.');
  }
});

export default router;
