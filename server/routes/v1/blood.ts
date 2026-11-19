import { Router, Response } from 'express';
import {
  AuthenticatedRequest,
  requireAuth,
  requireCapability,
  userHasCapability,
} from '../../middleware/auth';
import { createRateLimiter } from '../../middleware/rateLimit';
import {
  BloodServiceError,
  confirmCompletedDonationByCoordinator,
  correctDonationRecordByAdmin,
  createBloodRequest,
  exportBloodCsv,
  findMatchingDonorsForRequest,
  getBloodAdminOverview,
  getBloodDonorDashboard,
  getDonorProfileByUserId,
  listMyBloodRequests,
  registerBloodDonor,
  respondToContactRequestByDonor,
  reviewBloodRequestByCoordinator,
  searchPublicBloodDonors,
  sendDonorContactRequest,
  updateBloodDonorProfile,
  updateBloodRequestByRequester,
  updateDonorVerificationByAdmin,
} from '../../services/bloodService';

const router = Router();

const writeLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'blood_write',
});

function handleErr(res: Response, err: unknown, fallback: string) {
  if (err instanceof BloodServiceError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: fallback } });
}

// Public Privacy-Safe Donor Search (NEVER exposes donor phone or email)
router.get('/donors/search', (req: AuthenticatedRequest, res) => {
  try {
    const result = searchPublicBloodDonors({
      bloodGroup: typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup : undefined,
      includeCompatible: req.query.includeCompatible === 'true',
      division: typeof req.query.division === 'string' ? req.query.division : undefined,
      district: typeof req.query.district === 'string' ? req.query.district : undefined,
      upazila: typeof req.query.upazila === 'string' ? req.query.upazila : undefined,
      area: typeof req.query.area === 'string' ? req.query.area : undefined,
      availability: typeof req.query.availability === 'string' ? req.query.availability : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 12,
    });
    res.json(result);
  } catch (err) {
    handleErr(res, err, 'Unable to search blood donors.');
  }
});

// Authenticated Donor Profile & Dashboard
router.get('/donor/me', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json({ profile: getDonorProfileByUserId(req.user!.id) });
  } catch (err) {
    handleErr(res, err, 'Unable to load donor profile.');
  }
});

router.get('/donor/dashboard', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json(getBloodDonorDashboard(req.user!.id));
  } catch (err) {
    handleErr(res, err, 'Unable to load blood donor dashboard.');
  }
});

router.post('/donor/register', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const profile = registerBloodDonor(req.user!.id, req.body ?? {});
    res.status(201).json({ profile });
  } catch (err) {
    handleErr(res, err, 'Unable to register blood donor.');
  }
});

router.patch('/donor/profile', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const targetId = req.body?.profileId !== undefined ? Number(req.body.profileId) : null;
    const profile = updateBloodDonorProfile(req.user!.id, targetId, req.body ?? {});
    res.json({ profile });
  } catch (err) {
    handleErr(res, err, 'Unable to update blood donor profile.');
  }
});

// Donor Response (Accept / Decline) with Explicit Consent Recording
router.post(
  '/contact-requests/:id/respond',
  requireAuth,
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const contactRequest = respondToContactRequestByDonor(
        req.user!.id,
        Number(req.params.id),
        req.body ?? {},
      );
      res.json({ contactRequest });
    } catch (err) {
      handleErr(res, err, 'Unable to record donor response.');
    }
  },
);

// Blood Requests (Submit, Track, Requester Cancel/Close/Update Received)
router.post('/requests', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const request = createBloodRequest(req.user!.id, req.body ?? {});
    res.status(201).json({ request });
  } catch (err) {
    handleErr(res, err, 'Unable to submit blood request.');
  }
});

router.get('/requests/mine', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json(listMyBloodRequests(req.user!.id));
  } catch (err) {
    handleErr(res, err, 'Unable to load your blood requests.');
  }
});

router.patch('/requests/:id', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const request = updateBloodRequestByRequester(
      req.user!.id,
      Number(req.params.id),
      req.body ?? {},
    );
    res.json({ request });
  } catch (err) {
    handleErr(res, err, 'Unable to update blood request.');
  }
});

// Consent-Based Donor Contact Request (Requester with approved request OR Blood Coordinator)
router.post('/contact-requests', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const isCoord = userHasCapability(req.user, 'blood_coordinator');
    const contactRequest = sendDonorContactRequest(req.user!.id, isCoord, {
      bloodRequestId: Number(req.body?.bloodRequestId),
      donorId: Number(req.body?.donorId),
      note: req.body?.note,
    });
    res.status(201).json({ contactRequest });
  } catch (err) {
    handleErr(res, err, 'Unable to send donor contact request.');
  }
});

// --- Blood Donation Coordinator & Super Admin Endpoints (Server-Side RBAC Protected) ---

router.get(
  '/admin/overview',
  requireCapability('blood_coordinator'),
  (req: AuthenticatedRequest, res) => {
    try {
      const overview = getBloodAdminOverview({
        bloodGroup: typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup : undefined,
        district: typeof req.query.district === 'string' ? req.query.district : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      res.json(overview);
    } catch (err) {
      handleErr(res, err, 'Unable to load blood donation admin overview.');
    }
  },
);

router.patch(
  '/admin/donors/:id/verification',
  requireCapability('blood_coordinator'),
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const profile = updateDonorVerificationByAdmin(
        req.user!.id,
        Number(req.params.id),
        req.body?.verificationStatus,
      );
      res.json({ profile });
    } catch (err) {
      handleErr(res, err, 'Unable to update donor verification status.');
    }
  },
);

router.patch(
  '/admin/requests/:id/review',
  requireCapability('blood_coordinator'),
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const request = reviewBloodRequestByCoordinator(
        req.user!.id,
        Number(req.params.id),
        req.body ?? {},
      );
      res.json({ request });
    } catch (err) {
      handleErr(res, err, 'Unable to review blood request.');
    }
  },
);

router.get(
  '/admin/requests/:id/matches',
  requireCapability('blood_coordinator'),
  (req: AuthenticatedRequest, res) => {
    try {
      const includeCompatible = req.query.includeCompatible !== 'false';
      res.json(findMatchingDonorsForRequest(Number(req.params.id), includeCompatible));
    } catch (err) {
      handleErr(res, err, 'Unable to find matching donors.');
    }
  },
);

router.post(
  '/admin/donations/confirm',
  requireCapability('blood_coordinator'),
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const record = confirmCompletedDonationByCoordinator(req.user!.id, req.body ?? {});
      res.status(201).json({ record });
    } catch (err) {
      handleErr(res, err, 'Unable to confirm completed blood donation.');
    }
  },
);

router.patch(
  '/admin/donations/:id/correct',
  requireCapability('blood_coordinator'),
  writeLimiter,
  (req: AuthenticatedRequest, res) => {
    try {
      const record = correctDonationRecordByAdmin(
        req.user!.id,
        Number(req.params.id),
        req.body ?? {},
      );
      res.json({ record });
    } catch (err) {
      handleErr(res, err, 'Unable to correct donation record.');
    }
  },
);

router.get(
  '/admin/export',
  requireCapability('blood_coordinator'),
  (req: AuthenticatedRequest, res) => {
    try {
      const kind = req.query.kind === 'requests' ? 'requests' : 'donors';
      const csv = exportBloodCsv(kind);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="blood-${kind}-export.csv"`);
      res.send(csv);
    } catch (err) {
      handleErr(res, err, 'Unable to export blood donation records.');
    }
  },
);

export default router;
