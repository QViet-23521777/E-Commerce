import { Context, Next } from "hono";

// A non-empty string Postgres can store (a NUL byte makes the query fail).
const isText = (v: unknown): v is string => typeof v === "string" && !v.includes("\u0000");

export const validateRegister = async (c: Context, next: Next) => {
  try {
    const body = await c.req.json();
    const errors: string[] = [];

    if (!isText(body.name) || body.name.trim() === "") {
      errors.push("Name is required");
    } else if (body.name.length < 6) {
      errors.push("Name must be at least 6 characters long");
    }

    if (typeof body.email !== "string" || body.email.trim() === "") {
      errors.push("Email is required");
    } else {
      const emailRegex = /^\S+@\S+\.\S+$/;
      if (!isText(body.email) || !emailRegex.test(body.email)) {
        errors.push("Invalid email format");
      }
    }

    if (!isText(body.password) || body.password === "") {
      errors.push("Password is required");
    } else if (body.password.length < 8) {
      errors.push("Password must be at least 8 characters long");
    }

    if (errors.length > 0) {
      return c.json(
        {
          success: false,
          message: "Validation failed",
          errors,
        },
        400,
      );
    }

    c.set("validatedData", body);

    await next();
  } catch (error) {
    return c.json(
      {
        success: false,
        message: "Invalid request body",
      },
      400,
    );
  }
};

export const validateLogin = async (c: Context, next: Next) => {
  try {
    const body = await c.req.json();
    const errors: string[] = [];

    if (!isText(body.email) || body.email === "") {
      errors.push("Email is required");
    }

    if (!isText(body.password) || body.password === "") {
      errors.push("Password is required");
    }

    if (errors.length > 0) {
      return c.json(
        {
          success: false,
          message: "Validation failed",
          errors,
        },
        400,
      );
    }

    c.set("validatedData", body);

    await next();
  } catch (error) {
    return c.json(
      {
        success: false,
        message: "Invalid request body",
      },
      400,
    );
  }
};
