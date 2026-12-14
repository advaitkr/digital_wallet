
export class IdempotencyRepository {

    constructor(db) {

        this.db = db;

        this.statements = {

            findByKey: db.prepare(`

                SELECT
                    key,
                    fingerprint,
                    response,
                    created_at

                FROM idempotency_keys

                WHERE key = ?

            `),

            save: db.prepare(`

                INSERT INTO idempotency_keys (
                    key,
                    fingerprint,
                    response
                )

                VALUES (?, ?, ?)

            `)
        };
    }


    findByKey(key) {

        const record =
            this.statements.findByKey.get(key);

        if (!record) {

            return null;
        }

        return {

            key: record.key,

            fingerprint: record.fingerprint,

            response: JSON.parse(record.response),

            createdAt: record.created_at
        };
    }


    save(key, fingerprint, response) {

        this.statements.save.run(

            key,

            fingerprint,

            JSON.stringify(response)
        );
    }
}
