
import { Router } from "express";

export function createWalletRouter(controller) {

    const router = Router();

    // Create account

    router.post(
        "/accounts",
        controller.createAccount.bind(controller)
    );

    // Deposit money

    router.post(
        "/accounts/:id/deposit",
        controller.deposit.bind(controller)
    );

    // Read balance

    router.get(
        "/accounts/:id/balance",
        controller.getBalance.bind(controller)
    );

    // Transfer money

    router.post(
        "/transfers",
        controller.transfer.bind(controller)
    );

    return router;
}

