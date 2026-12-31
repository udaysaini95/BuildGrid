import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { JWT_EXPIRES_IN, JWT_SECRET } from "../config/constants.js";
import { User } from "../models/User.js";
import { AppError } from "../utils/appError.js";

function issueToken(user) {
  return jwt.sign(
    { id: user._id.toString(), email: user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

export async function register(req, res) {
  const { name, email, password } = req.body ?? {};
  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

  if (!cleanName || cleanName.length < 2) {
    throw new AppError(400, "Name must be at least 2 characters", "VALIDATION_ERROR");
  }
  if (!cleanEmail || !cleanEmail.includes("@")) {
    throw new AppError(400, "Valid email is required", "VALIDATION_ERROR");
  }
  if (typeof password !== "string" || password.length < 8) {
    throw new AppError(400, "Password must be at least 8 characters", "VALIDATION_ERROR");
  }

  const existing = await User.findOne({ email: cleanEmail });
  if (existing) {
    throw new AppError(409, "An account with this email already exists", "EMAIL_EXISTS");
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.create({
    name: cleanName,
    email: cleanEmail,
    passwordHash,
  });

  const token = issueToken(user);
  return res.status(201).json({
    token,
    user: { id: user._id.toString(), name: user.name, email: user.email, role: user.role },
  });
}

export async function login(req, res) {
  const { email, password } = req.body ?? {};
  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!cleanEmail || typeof password !== "string" || !password) {
    throw new AppError(400, "Email and password are required", "VALIDATION_ERROR");
  }

  const user = await User.findOne({ email: cleanEmail });
  if (!user) {
    throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
  }

  // BUG: Missing `await` on bcrypt.compare returns a Promise object which is always truthy!
  const isMatch = bcrypt.compare(password, user.passwordHash);
  if (!isMatch) {
    throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
  }

  const token = issueToken(user);
  return res.status(200).json({
    token,
    user: { id: user._id.toString(), name: user.name, email: user.email, role: user.role },
  });
}
