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
} from '../../services/community/bloodService';
import {
  createBloodCamp,
  createHospital,
  listBloodCamps,
  listHospitals,
  listPublicVerifiedBloodRequests,
  OperationsServiceError,
  registerForBloodCamp,
} from '../../services/operations/operationsService';
import {
  generateBloodDonationsCsvReport,
  generateBloodNetworkReportPdf,
} from '../../services/operations/reportService';

const router = Router();

const writeLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'blood_write',
});

function handleErr(res: Response, err: unknown, fallback: string) {
  if (err instanceof BloodServiceError || err instanceof OperationsServiceError) {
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

// Public Privacy-Safe Verified Blood Requests, Hospital Directory & Donation Camps
router.get('/requests/public', (_req, res) => {
  try {
    res.json({ requests: listPublicVerifiedBloodRequests() });
  } catch (err) {
    handleErr(res, err, 'Unable to load verified emergency blood requests.');
  }
});

router.get('/hospitals', (req: AuthenticatedRequest, res) => {
  try {
    const isCoord = userHasCapability(req.user, 'blood_coordinator');
    res.json({
      hospitals: listHospitals({
        division: typeof req.query.division === 'string' ? req.query.division : undefined,
        district: typeof req.query.district === 'string' ? req.query.district : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        includeInactive: isCoord && req.query.all === 'true',
      }),
    });
  } catch (err) {
    handleErr(res, err, 'Unable to load hospital directory.');
  }
});

router.post('/admin/hospitals', requireCapability('blood_coordinator'), writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const hospital = createHospital(req.user!.id, req.body ?? {});
    res.status(201).json({ hospital });
  } catch (err) {
    handleErr(res, err, 'Unable to add hospital.');
  }
});

router.get('/camps', (req: AuthenticatedRequest, res) => {
  try {
    const isCoord = userHasCapability(req.user, 'blood_coordinator');
    res.json({ camps: listBloodCamps(req.user?.id, isCoord && req.query.all === 'true') });
  } catch (err) {
    handleErr(res, err, 'Unable to load blood donation camps.');
  }
});

router.post('/camps/:id/register', requireAuth, writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const camp = registerForBloodCamp(req.user!.id, Number(req.params.id), req.body ?? {});
    res.status(201).json({ camp });
  } catch (err) {
    handleErr(res, err, 'Unable to register for blood donation camp.');
  }
});

router.post('/admin/camps', requireCapability('blood_coordinator'), writeLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const camp = createBloodCamp(req.user!.id, req.body ?? {});
    res.status(201).json({ camp });
  } catch (err) {
    handleErr(res, err, 'Unable to create blood donation camp.');
  }
});

// Proper Executive Reports (Structured Excel CSV + Branded A4 PDF)
router.get('/admin/export', requireCapability('blood_coordinator'), (req: AuthenticatedRequest, res) => {
  try {
    const kind =
      req.query.kind === 'requests'
        ? 'requests'
        : req.query.kind === 'donors'
          ? 'donors'
          : 'donations';
    const csv = generateBloodDonationsCsvReport(req.user?.name || 'Blood Coordinator', kind);
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Blood-${kind}-Report-${dateTag}.csv"`);
    res.send(csv);
  } catch (err) {
    handleErr(res, err, 'Unable to export blood donation report.');
  }
});

router.get('/admin/export-donations', requireCapability('blood_coordinator'), (req: AuthenticatedRequest, res) => {
  try {
    const csv = generateBloodDonationsCsvReport(req.user?.name || 'Blood Coordinator', 'donations');
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Blood-Donations-Report-${dateTag}.csv"`);
    res.send(csv);
  } catch (err) {
    handleErr(res, err, 'Unable to export blood donations report.');
  }
});

router.get('/admin/export-report.pdf', requireCapability('blood_coordinator'), async (req: AuthenticatedRequest, res) => {
  try {
    const pdf = await generateBloodNetworkReportPdf(req.user?.name || 'Blood Coordinator');
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Blood-Network-Report-${dateTag}.pdf"`);
    res.send(pdf);
  } catch (err) {
    handleErr(res, err, 'Unable to generate Blood Network PDF report.');
  }
});

export default router;
