import { Router, type IRouter } from "express";
import healthRouter from "./health";
import platEgaWebhookRouter from "./platega-webhook";

const router: IRouter = Router();

router.use(healthRouter);
router.use(platEgaWebhookRouter);

export default router;
