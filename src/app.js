import express from "express";

import { createDatabase }
    from "./database/database.js";

import { WalletRepository }
    from "./repositories/wallet.repository.js";

import { IdempotencyRepository }
    from "./repositories/idempotency.repository.js";

import { WalletService }
    from "./services/wallet.service.js";

import { WalletController }
    from "./controllers/wallet.controller.js";

import { createWalletRouter }
    from "./routes/wallet.routes.js";

import { AppError }
    from "./errors/app.error.js";


export function createApp(db = createDatabase()) {

    const app = express();

    app.disable("x-powered-by");

    app.use(express.json({
        limit: "16kb"
    }));


    // ====================================
    // COMPOSITION ROOT
    // ====================================

    const repository =
        new WalletRepository(db);

    const idempotencyRepository =
        new IdempotencyRepository(db);

    const service = new WalletService(

        repository,

        idempotencyRepository
    );

    const controller =
        new WalletController(service);


    // ====================================
    // HEALTH CHECK
    // ====================================

    app.get("/health", (req, res) => {

        return res.status(200).json({

            status: "ok"
        });
    });


    // ====================================
    // REGISTER ROUTES
    // ====================================

    app.use(createWalletRouter(controller));


    // ====================================
    // UNKNOWN ROUTES
    // ====================================

    app.use((req, res) => {

        return res.status(404).json({

            error: {

                code: "ROUTE_NOT_FOUND",

                message: "Endpoint not found"
            }
        });
    });


    // ====================================
    // CENTRALIZED ERROR HANDLING
    // ====================================

    app.use((error, req, res, next) => {

        if (res.headersSent) {

            return next(error);
        }

        if (error instanceof AppError) {

            return res.status(
                error.statusCode
            ).json({

                error: {

                    code: error.code,

                    message: error.message
                }
            });
        }

        if (error.type === "entity.parse.failed") {

            return res.status(400).json({

                error: {

                    code: "INVALID_JSON",

                    message: "Request body contains invalid JSON"
                }
            });
        }

        if (error.type === "entity.too.large") {

            return res.status(413).json({

                error: {

                    code: "PAYLOAD_TOO_LARGE",

                    message: "Request body is too large"
                }
            });
        }

        if (error.status === 415) {

            return res.status(415).json({

                error: {

                    code: "UNSUPPORTED_MEDIA_TYPE",

                    message: "Unsupported request body encoding"
                }
            });
        }

        console.error(error);

        return res.status(500).json({

            error: {

                code: "INTERNAL_ERROR",

                message: "Internal server error"
            }
        });
    });

    return app;
}
