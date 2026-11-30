import cors from "cors";
import express, { Request } from "express";
import helmet from "helmet";
import path from "node:path";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { eventsRouter } from "./routes/events";
import { healthRouter } from "./routes/health";
import { sourcesRouter } from "./routes/sources";
import { webhooksRouter } from "./routes/webhooks";

type RequestWithRawBody = Request & { rawBody?: Buffer };

export const createApp = () => {
  const app = express();

  app.set("trust proxy", 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.tailwindcss.com"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
          connectSrc: ["'self'"],
          imgSrc: ["'self'", "data:"],
        },
      },
    })
  );

  app.use(cors());

  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as RequestWithRawBody).rawBody = buf;
      },
    })
  );

  const publicDir = path.resolve(process.cwd(), "public");
  app.use(express.static(publicDir));

  app.use("/api/health", healthRouter);
  app.use("/api/webhooks", webhooksRouter);
  app.use("/api/events", eventsRouter);
  app.use("/api/sources", sourcesRouter);

  app.use("/api", notFoundHandler);
  app.use(errorHandler);

  return app;
};
