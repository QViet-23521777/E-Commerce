# Testing payment-service

Automated tests run against a real Postgres test database; calls to
inventory-service and activity-service are faked, so neither has to run.

```bash
# from be-e.commerce/
docker compose up -d postgres
cd services/paymentServices
npm install
npm test
```

`TEST_DATABASE_URL` overrides the default
`postgres://ecommerce:ecommerce@localhost:5433/payment_test`.

For manual calls against a running service, use `payment-test.http`
(VS Code REST Client). Set `MOMO_MOCK=true` in `.env` / `.env.docker` to get
mock MoMo URLs and skip IPN signature checks locally.
