
export class WalletController {

    constructor(service) {

        this.service = service;
    }


    // ========================================
    // CREATE ACCOUNT
    // ========================================

    createAccount(req, res) {

        const account =
            this.service.createAccount();

        return res.status(201).json(account);
    }


    // ========================================
    // DEPOSIT MONEY
    // ========================================

    deposit(req, res) {

        const accountId = req.params.id;

        const { amount } = req.body ?? {};

        // Extract idempotency key from HTTP header

        const idempotencyKey =
            req.get("Idempotency-Key");


        // Forward all three arguments

        const result = this.service.deposit(

            accountId,

            amount,

            idempotencyKey
        );

        return res.status(200).json(result);
    }


    // ========================================
    // GET BALANCE
    // ========================================

    getBalance(req, res) {

        const accountId = req.params.id;

        const result =
            this.service.getBalance(accountId);

        return res.status(200).json(result);
    }


    // ========================================
    // TRANSFER MONEY
    // ========================================

    transfer(req, res) {

        const {

            fromAccountId,

            toAccountId,

            amount

        } = req.body ?? {};


        // Extract idempotency key from HTTP header

        const idempotencyKey =
            req.get("Idempotency-Key");


        // Forward all four arguments

        const result = this.service.transfer(

            fromAccountId,

            toAccountId,

            amount,

            idempotencyKey
        );

        return res.status(200).json(result);
    }
}
