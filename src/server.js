
import { createApp } from "./app.js";

import { createDatabase } from "./database/database.js";

// 1. Server configuration

const PORT = Number(process.env.PORT ?? 3000);

const DB_FILE = process.env.DB_FILE ?? "wallet.db";

// 2. Initialize persistent database

const db = createDatabase(DB_FILE);

// 3. Initialize application

const app = createApp(db);

// 4. Start HTTP server

const server = app.listen(PORT, () => {

    console.log(
        `Wallet service running on http://localhost:${PORT}`
    );

    console.log(`Database: ${DB_FILE}`);
});

// 5. Handle startup failure

server.on("error", (error) => {

    console.error("Server error:", error.message);

    db.close();

    process.exitCode = 1;
});

// 6. Graceful shutdown

let shuttingDown = false;

function shutdown(signal) {

    if (shuttingDown) {
        return;
    }

    shuttingDown = true;

    console.log(`\nReceived ${signal}`);

    server.close((error) => {

        try {

            db.close();

            console.log("Database connection closed");

        } catch (closeError) {

            console.error(closeError);

            process.exitCode = 1;
        }

        if (error) {

            console.error(error);

            process.exitCode = 1;
        }

        console.log("Wallet service stopped");
    });
}

process.on("SIGINT", () => shutdown("SIGINT"));

process.on("SIGTERM", () => shutdown("SIGTERM"));
