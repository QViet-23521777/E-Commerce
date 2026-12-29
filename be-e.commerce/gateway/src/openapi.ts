import { dispatchPaths } from "./openapi.dispatch";
export const openapiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Gateway API",
    version: "1.0.0",
    description:
      "OpenAPI documentation for API Gateway. Most endpoints proxy to underlying services.",
  },
  servers: [{ url: "/" }],
  tags: [
    { name: "Health" },
    { name: "Users" },
    { name: "Admin" },
    { name: "Products" },
    { name: "Payments" },
    { name: "Activities" },
    { name: "Inventory" },
    { name: "Sellers" },
    { name: "Permissions" },
    { name: "Tracking", description: "Deliveries, for admins" },
    { name: "Hub", description: "Hub workers only (role hub_staff)" },
    { name: "Shipper", description: "Shippers only (role shipper)" },
  ],
  components: {
    securitySchemes: {
      BearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
    schemas: {
      RegisterRequest: {
        type: "object",
        required: ["name", "email", "password"],
        properties: {
          name: { type: "string", example: "Nguyen Van A" },
          email: { type: "string", format: "email", example: "a@example.com" },
          password: { type: "string", example: "P@ssw0rd123" },
        },
      },
      LoginRequest: {
        type: "object",
        required: ["email", "password"],
        properties: {
          email: { type: "string", format: "email", example: "a@example.com" },
          password: { type: "string", example: "P@ssw0rd123" },
        },
      },
      CreateAdminRequest: {
        type: "object",
        required: ["name", "email"],
        properties: {
          name: { type: "string", example: "Admin A" },
          email: {
            type: "string",
            format: "email",
            example: "admin@example.com",
          },
        },
      },
      VerifyAdminRequest: {
        type: "object",
        required: ["email", "token", "password"],
        properties: {
          email: {
            type: "string",
            format: "email",
            example: "admin@example.com",
          },
          token: { type: "string" },
          password: { type: "string", example: "P@ssw0rd123" },
        },
      },
      AdminLoginRequest: {
        type: "object",
        required: ["email", "password", "token"],
        properties: {
          email: {
            type: "string",
            format: "email",
            example: "admin@example.com",
          },
          password: { type: "string", example: "P@ssw0rd123" },
          token: { type: "string" },
        },
      },
      BanUserRequest: {
        type: "object",
        required: ["userId"],
        properties: {
          userId: { type: "string" },
        },
      },
      SecondFactorAuthRequest: {
        type: "object",
        required: ["userId", "otp"],
        properties: {
          userId: { type: "string" },
          otp: { type: "string", example: "123456" },
        },
      },
      RefreshTokenRequest: {
        type: "object",
        required: ["refreshToken"],
        properties: {
          refreshToken: { type: "string" },
        },
      },
      StaffChangePasswordRequest: {
        type: "object",
        required: ["oldPassword", "newPassword"],
        properties: {
          oldPassword: { type: "string", example: "Staff123!" },
          newPassword: { type: "string", minLength: 8, example: "Moi12345!" },
          logoutOtherDevices: { type: "boolean", description: "Also sign out other devices; the answer then carries new tokens for this one" },
        },
      },
      HubScanRequest: {
        type: "object",
        required: ["orderId", "type"],
        properties: {
          orderId: { type: "string" },
          type: {
            type: "string",
            enum: ["picked_up", "arrived_hub", "departed_hub", "customs_cleared", "out_for_delivery", "delivered", "failed_attempt"],
            example: "picked_up",
          },
          shipperId: { type: "string", description: "Optional with out_for_delivery; must be the shipper who accepted" },
          note: { type: "string" },
        },
      },
      ShipperLocationRequest: {
        type: "object",
        required: ["lat", "lng"],
        properties: {
          lat: { type: "number", example: 10.7336 },
          lng: { type: "number", example: 106.7218 },
          accuracy: { type: "number", description: "Metres", example: 12 },
        },
      },
      ShipperCompleteRequest: {
        type: "object",
        required: ["result"],
        properties: {
          result: { type: "string", enum: ["delivered", "failed"], example: "delivered" },
          note: { type: "string" },
        },
      },
      SendResetPasswordEmailRequest: {
        type: "object",
        required: ["email"],
        properties: {
          email: { type: "string", format: "email", example: "a@example.com" },
        },
      },
      VerifyResetPasswordRequest: {
        type: "object",
        required: ["otp"],
        properties: {
          otp: { type: "string", example: "123456" },
        },
      },
      ChangePasswordRequest: {
        type: "object",
        required: ["token", "newPassword", "oldPassword"],
        properties: {
          token: { type: "string" },
          newPassword: { type: "string", example: "P@ssw0rd123" },
          oldPassword: { type: "string", example: "P@ssw0rd123" },
          logoutOtherDevices: { type: "boolean", description: "Also sign out other devices; the answer then carries new tokens for this one" },
        },
      },
      UpdateProfileRequest: {
        type: "object",
        properties: {
          name: { type: "string" },
          walletId: { type: "string" },
        },
      },
      WalletAmountRequest: {
        type: "object",
        required: ["amount"],
        properties: {
          amount: { type: "number", example: 100000 },
        },
      },
      CreateMomoPaymentRequest: {
        type: "object",
        properties: {
          amount: { type: "number", example: 199000 },
          orderInfo: { type: "string", example: "Order #123" },
          redirectUrl: {
            type: "string",
            example: "https://example.com/return",
          },
          extraData: { type: "string" },
          lang: { type: "string", enum: ["vi", "en"], example: "vi" },
          items: {
            type: "array",
            items: {
              type: "object",
              required: ["productId", "quantity"],
              properties: {
                productId: { type: "string" },
                quantity: { type: "integer", minimum: 1, example: 1 },
              },
            },
          },
        },
      },
      AddActivityRequest: {
        type: "object",
        required: ["userId", "activity"],
        properties: {
          userId: { type: "string", example: "6639f3e0c1d2a3b4c5d6e7f8" },
          activity: {
            type: "string",
            enum: ["view", "search", "click", "buy"],
            example: "view",
          },
          keyword: { type: "string", example: "iphone 15" },
          productId: { type: "string", example: "6639f3e0c1d2a3b4c5d6e7f8" },
          categoryId: { type: "string", example: "electronics" },
          metadata: {
            type: "object",
            additionalProperties: true,
            example: { source: "homepage", campaign: "summer-sale" },
          },
        },
      },
      CheckActionPermissionRequest: {
        type: "object",
        required: ["userId", "action"],
        properties: {
          userId: { type: "string", example: "user_123" },
          action: { type: "string", example: "admin:users.read" },
        },
      },
    },
  },
  paths: {
    ...dispatchPaths,
    "/health": {
      get: {
        tags: ["Health"],
        summary: "Gateway health check",
        responses: { "200": { description: "OK" } },
      },
    },
    "/admin/health": {
      get: {
        tags: ["Health"],
        summary: "Admin health page (monitor)",
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/users/register": {
      post: {
        tags: ["Users"],
        summary: "Register (proxied)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/RegisterRequest" },
            },
          },
        },
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/users/login": {
      post: {
        tags: ["Users"],
        summary: "Login (proxied)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/LoginRequest" },
            },
          },
        },
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/users/second-factor-auth": {
      post: {
        tags: ["Users"],
        summary: "2FA verify OTP (proxied)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/SecondFactorAuthRequest" },
            },
          },
        },
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/users/refresh-token": {
      post: {
        tags: ["Users"],
        summary: "Refresh token (proxied)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/RefreshTokenRequest" },
            },
          },
        },
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/users/verify-email": {
      get: {
        tags: ["Users"],
        summary: "Verify email (proxied)",
        parameters: [
          {
            name: "token",
            in: "query",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/users/send-reset-password-email": {
      post: {
        tags: ["Users"],
        summary: "Send reset password email (proxied)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/SendResetPasswordEmailRequest",
              },
            },
          },
        },
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/users/verify-resetpassword": {
      post: {
        tags: ["Users"],
        summary: "Verify reset password OTP (proxied)",
        parameters: [
          {
            name: "token",
            in: "query",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/VerifyResetPasswordRequest",
              },
            },
          },
        },
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/users/change-password": {
      post: {
        tags: ["Users"],
        summary: "Change password (proxied)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ChangePasswordRequest" },
            },
          },
        },
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/users/logout": {
      post: {
        tags: ["Users"],
        summary: "Logout (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/users/profile": {
      get: {
        tags: ["Users"],
        summary: "Get current profile (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
      put: {
        tags: ["Users"],
        summary: "Update current profile (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/UpdateProfileRequest" },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
      delete: {
        tags: ["Users"],
        summary: "Delete current account (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/users/profile/{id}": {
      get: {
        tags: ["Users"],
        summary: "Get user profile by id (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/products/search": {
      get: {
        tags: ["Products"],
        summary: "Search products by name, type, shop or description; accents, spaces and vi/en do not matter (proxied)",
        parameters: [
          {
            name: "q",
            in: "query",
            required: true,
            schema: { type: "string" },
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer" },
          },
        ],
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/products/top/purchases": {
      get: {
        tags: ["Products"],
        summary: "Top purchases (proxied)",
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/products/top/sale": {
      get: {
        tags: ["Products"],
        summary: "Top sale (proxied)",
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/products/top/point": {
      get: {
        tags: ["Products"],
        summary: "Top point (proxied)",
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/products/top/list-type": {
      get: {
        tags: ["Products"],
        summary: "Top list type (proxied)",
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/products/top/type/{type}": {
      get: {
        tags: ["Products"],
        summary: "Top by type (proxied)",
        parameters: [
          {
            name: "type",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/admin/login": {
      post: {
        tags: ["Admin"],
        summary: "Admin login (proxied)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AdminLoginRequest" },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "403": { description: "Forbidden" },
        },
      },
    },
    "/api/admin/create": {
      post: {
        tags: ["Admin"],
        summary: "Create admin invite (requires admin Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateAdminRequest" },
            },
          },
        },
        responses: {
          "201": { description: "Created" },
          "401": { description: "Unauthorized" },
          "403": { description: "Forbidden" },
        },
      },
    },
    "/api/admin/verify": {
      post: {
        tags: ["Admin"],
        summary: "Verify admin (proxied)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/VerifyAdminRequest" },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
          "403": { description: "Forbidden" },
        },
      },
    },
    "/api/admin/ban-user": {
      post: {
        tags: ["Admin"],
        summary: "Ban user (requires admin Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/BanUserRequest" },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
          "403": { description: "Forbidden" },
        },
      },
    },
    "/api/products": {
      post: {
        tags: ["Products"],
        summary: "Create product (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["name", "description", "price", "type", "image"],
                properties: {
                  name: { type: "string" },
                  description: { type: "string" },
                  price: { type: "number", minimum: 0 },
                  type: { type: "string" },
                  image: { type: "string", format: "binary" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/products/{productId}": {
      get: {
        tags: ["Products"],
        summary: "Get product by id (proxied)",
        parameters: [
          {
            name: "productId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/payments/momo/create": {
      post: {
        tags: ["Payments"],
        summary: "Create MoMo payment (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateMomoPaymentRequest" },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/payments/momo/ipn": {
      post: {
        tags: ["Payments"],
        summary: "MoMo IPN (proxied)",
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/payments/vnpay/create": {
      post: {
        tags: ["Payments"],
        summary: "Create VNPay payment URL (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateMomoPaymentRequest" },
            },
          },
        },
        responses: {
          "201": { description: "Created — data.payUrl redirects to VNPay" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/payments/vnpay/ipn": {
      get: {
        tags: ["Payments"],
        summary: "VNPay IPN (proxied, vnp_* query, HMAC-SHA512 verified)",
        responses: { "200": { description: "{ RspCode, Message }" } },
      },
    },
    "/api/payments/vnpay/return": {
      get: {
        tags: ["Payments"],
        summary: "Verify VNPay return query (vnp_*) and return order status",
        responses: {
          "200": { description: "OK" },
          "400": { description: "Invalid signature / amount / order" },
        },
      },
    },
    "/api/payments/wallet/checkout": {
      post: {
        tags: ["Payments"],
        summary: "Checkout using wallet (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateMomoPaymentRequest" },
            },
          },
        },
        responses: {
          "201": { description: "Created" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/payments/{orderId}": {
      get: {
        tags: ["Payments"],
        summary: "Get payment status (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "orderId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/wallets": {
      post: {
        tags: ["Payments"],
        summary: "Create wallet (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/WalletAmountRequest" },
            },
          },
        },
        responses: {
          "201": { description: "Created" },
          "401": { description: "Unauthorized" },
        },
      },
      get: {
        tags: ["Payments"],
        summary: "Get wallet details (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/wallets/credit": {
      post: {
        tags: ["Payments"],
        summary: "Credit wallet (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/WalletAmountRequest" },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/recommendations/home": {
      get: {
        tags: ["Recommendations"],
        summary: "Personal recommendations and recently viewed products (own account)",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1 } },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/recommendations/also-bought/{productId}": {
      get: {
        tags: ["Recommendations"],
        summary: "Products bought by the buyers of this one",
        parameters: [
          { name: "productId", in: "path", required: true, schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1 } },
        ],
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/activities": {
      post: {
        tags: ["Activities"],
        summary: "Add activity (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AddActivityRequest" },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/activities/flush/{userId}": {
      post: {
        tags: ["Activities"],
        summary: "Flush activities (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "userId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/activities/queue/{userId}": {
      get: {
        tags: ["Activities"],
        summary: "Queue status (own account only)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "userId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "OK" } },
      },
      delete: {
        tags: ["Activities"],
        summary: "Clear queue (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "userId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/activities/history/{userId}": {
      get: {
        tags: ["Activities"],
        summary: "History (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "userId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/activities/recent/{userId}": {
      get: {
        tags: ["Activities"],
        summary: "Recent activities (own account only)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "userId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/inventory": {
      post: {
        tags: ["Inventory"],
        summary: "Create inventory entry (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "productId", "quantity", "sellerId"],
                properties: {
                  name: { type: "string", example: "Kho HCM - SP A" },
                  productId: {
                    type: "string",
                    example: "6639f3e0c1d2a3b4c5d6e7f8",
                  },
                  quantity: { type: "integer", minimum: 1, example: 10 },
                  sellerId: {
                    type: "string",
                    example: "6639f3e0c1d2a3b4c5d6e7f8",
                  },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/inventory/search": {
      get: {
        tags: ["Inventory"],
        summary: "Search inventory by name (internal)",
        parameters: [
          {
            name: "name",
            in: "query",
            required: false,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/inventory/seller/{sellerId}": {
      get: {
        tags: ["Inventory"],
        summary: "Get inventory by seller id (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "sellerId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/inventory/{inventoryId}": {
      get: {
        tags: ["Inventory"],
        summary: "Get inventory by id (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "inventoryId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
      put: {
        tags: ["Inventory"],
        summary: "Update inventory quantity (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "inventoryId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["quantity"],
                properties: {
                  quantity: { type: "integer", minimum: 1, example: 10 },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
      delete: {
        tags: ["Inventory"],
        summary: "Delete inventory (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "inventoryId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/inventory/check": {
      post: {
        tags: ["Inventory"],
        summary: "Check inventory availability (internal)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["items"],
                properties: {
                  items: {
                    type: "array",
                    minItems: 1,
                    items: {
                      type: "object",
                      required: ["inventoryId", "quantity"],
                      properties: {
                        inventoryId: { type: "string" },
                        quantity: { type: "integer", minimum: 1 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/sellers/create": {
      post: {
        tags: ["Sellers"],
        summary: "Create seller account (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["userId", "address", "phone"],
                properties: {
                  userId: {
                    type: "string",
                    example: "6639f3e0c1d2a3b4c5d6e7f8",
                  },
                  address: { type: "string", example: "123 Nguyen Hue" },
                  phone: { type: "string", example: "0909123456" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/sellers/verify": {
      post: {
        tags: ["Sellers"],
        summary: "Verify seller account (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["userId", "otp"],
                properties: {
                  userId: {
                    type: "string",
                    example: "6639f3e0c1d2a3b4c5d6e7f8",
                  },
                  otp: { type: "string", example: "123456" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/sellers/{userId}": {
      get: {
        tags: ["Sellers"],
        summary: "Get seller profile (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "userId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
      put: {
        tags: ["Sellers"],
        summary: "Update seller profile (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "userId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { type: "object" },
            },
          },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
      delete: {
        tags: ["Sellers"],
        summary: "Delete seller profile (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "userId",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/hub/login": {
      post: {
        tags: ["Hub"],
        summary: "Sign in as a hub worker (no OTP); returns data and tokens",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/LoginRequest" } } },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "INVALID_CREDENTIALS" },
          "403": { description: "WRONG_PORTAL or ACCOUNT_DISABLED" },
          "429": { description: "Too many failed attempts" },
        },
      },
    },
    "/api/hub/refresh-token": {
      post: {
        tags: ["Hub"],
        summary: "New access token",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/RefreshTokenRequest" } } },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "INVALID_TOKEN or TOKEN_EXPIRED" },
          "403": { description: "WRONG_PORTAL or ACCOUNT_DISABLED" },
        },
      },
    },
    "/api/hub/logout": {
      post: {
        tags: ["Hub"],
        summary: "Cancel the refresh token",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
          "403": { description: "Token of another role" },
        },
      },
    },
    "/api/hub/change-password": {
      post: {
        tags: ["Hub"],
        summary: "Change own password",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/StaffChangePasswordRequest" } } },
        },
        responses: {
          "200": { description: "OK" },
          "400": { description: "OLD_PASSWORD_INCORRECT, PASSWORD_SAME_AS_OLD or too short" },
          "401": { description: "Unauthorized" },
          "403": { description: "Token of another role" },
        },
      },
    },
    "/api/hub/me": {
      get: {
        tags: ["Hub"],
        summary: "My hub and the orders it can scan",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
          "403": { description: "Token of another role" },
        },
      },
    },
    "/api/hub/scan": {
      post: {
        tags: ["Hub"],
        summary: "Scan an order at my hub",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/HubScanRequest" } } },
        },
        responses: {
          "200": { description: "OK" },
          "400": { description: "Invalid scan data" },
          "401": { description: "Unauthorized" },
          "403": { description: "Token of another role" },
        },
      },
    },
    "/api/shipper/login": {
      post: {
        tags: ["Shipper"],
        summary: "Sign in as a shipper (no OTP); returns data and tokens",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/LoginRequest" } } },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "INVALID_CREDENTIALS" },
          "403": { description: "WRONG_PORTAL or ACCOUNT_DISABLED" },
          "429": { description: "Too many failed attempts" },
        },
      },
    },
    "/api/shipper/refresh-token": {
      post: {
        tags: ["Shipper"],
        summary: "New access token",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/RefreshTokenRequest" } } },
        },
        responses: {
          "200": { description: "OK" },
          "401": { description: "INVALID_TOKEN or TOKEN_EXPIRED" },
          "403": { description: "WRONG_PORTAL or ACCOUNT_DISABLED" },
        },
      },
    },
    "/api/shipper/logout": {
      post: {
        tags: ["Shipper"],
        summary: "Cancel the refresh token",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
          "403": { description: "Token of another role" },
        },
      },
    },
    "/api/shipper/change-password": {
      post: {
        tags: ["Shipper"],
        summary: "Change own password",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/StaffChangePasswordRequest" } } },
        },
        responses: {
          "200": { description: "OK" },
          "400": { description: "OLD_PASSWORD_INCORRECT, PASSWORD_SAME_AS_OLD or too short" },
          "401": { description: "Unauthorized" },
          "403": { description: "Token of another role" },
        },
      },
    },
    "/api/shipper/me": {
      get: {
        tags: ["Shipper"],
        summary: "My hub and the orders I am delivering",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "OK" },
          "401": { description: "Unauthorized" },
          "403": { description: "Token of another role" },
        },
      },
    },
    "/api/shipper/orders/{orderId}/location": {
      post: {
        tags: ["Shipper"],
        summary: "Send my GPS position for an order",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/ShipperLocationRequest" } } },
        },
        responses: {
          "200": { description: "OK" },
          "400": { description: "Invalid position" },
          "401": { description: "Unauthorized" },
          "403": { description: "Token of another role" },
        },
      },
    },
    "/api/shipper/orders/{orderId}/complete": {
      post: {
        tags: ["Shipper"],
        summary: "Finish a delivery",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/ShipperCompleteRequest" } } },
        },
        responses: {
          "200": { description: "OK" },
          "400": { description: "Invalid result" },
          "401": { description: "Unauthorized" },
          "403": { description: "Token of another role" },
        },
      },
    },
    "/api/permissions/check": {
      post: {
        tags: ["Permissions"],
        summary: "Check action permission (requires Bearer token)",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/CheckActionPermissionRequest",
              },
            },
          },
        },
        responses: {
          "200": { description: "Permission granted" },
          "401": { description: "Unauthorized" },
          "403": { description: "Forbidden" },
        },
      },
    },
  },
} as const;
