import { Router } from 'express';
import { verifyCsrfOrigin } from '../../middleware/auth';
import authRoutes from './auth';
import publicRoutes from './public';
import donorRoutes from './donor';
import autopayRoutes from './autopay';
import plannerRoutes from './planner';
import assistantRoutes from './assistant';
import adminRoutes from './admin';
import webhookRoutes from './webhooks';
import volunteerRoutes from './volunteers';
import bloodRoutes from './blood';
import notificationRoutes from './notifications';
import cloudSqlRoutes from './cloudsql';

const v1Router = Router();

v1Router.use(verifyCsrfOrigin);
v1Router.use('/auth', authRoutes);
v1Router.use('/public', publicRoutes);
v1Router.use('/donor', donorRoutes);
v1Router.use('/autopay', autopayRoutes);
v1Router.use('/planner', plannerRoutes);
v1Router.use('/assistant', assistantRoutes);
v1Router.use('/admin', adminRoutes);
v1Router.use('/webhooks', webhookRoutes);
v1Router.use('/volunteers', volunteerRoutes);
v1Router.use('/blood', bloodRoutes);
v1Router.use('/notifications', notificationRoutes);
v1Router.use('/cloud', cloudSqlRoutes);

export default v1Router;
