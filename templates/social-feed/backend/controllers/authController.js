import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { JWT_EXPIRES_IN, JWT_SECRET } from "../config/constants.js";
import { User } from "../models/User.js";
import { AppError } from "../utils/appError.js";

function issueToken(user) {
  return jwt.sign(
    {
      id: user._id.toString(),
      username: user.username,
      role: user.role,
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

export async function register(req, res) {
  const { username, displayName, email, password, bio, role } = req.body ?? {};
  const cleanUsername = typeof username === "string" ? username.trim().toLowerCase() : "";
  const cleanDisplay = typeof displayName === "string" ? displayName.trim() : "";
  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

  if (!cleanUsername || cleanUsername.length < 3) {
    throw new AppError(400, "Username must be at least 3 characters", "VALIDATION_ERROR");
  }
  if (!cleanDisplay || cleanDisplay.length < 2) {
    throw new AppError(400, "Display name must be at least 2 characters", "VALIDATION_ERROR");
  }
  if (!cleanEmail || !cleanEmail.includes("@")) {
    throw new AppError(400, "Valid email is required", "VALIDATION_ERROR");
  }
  if (typeof password !== "string" || password.length < 8) {
    throw new AppError(400, "Password must be at least 8 characters", "VALIDATION_ERROR");
  }

  const existing = await User.findOne({
    $or: [{ email: cleanEmail }, { username: cleanUsername }],
  });
  if (existing) {
    throw new AppError(409, "Username or email already exists", "USER_EXISTS");
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.create({
    username: cleanUsername,
    displayName: cleanDisplay,
    email: cleanEmail,
    passwordHash,
    bio: typeof bio === "string" ? bio.trim() : "",
    role: role === "ADMIN" ? "ADMIN" : "USER",
  });

  const token = issueToken(user);
  return res.status(201).json({
    token,
    user: {
      id: user._id.toString(),
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      role: user.role,
    },
  });
}

export async function login(req, res) {
  const { email, password } = req.body ?? {};
  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!cleanEmail || typeof password !== "string" || !password) {
    throw new AppError(400, "Email and password required", "VALIDATION_ERROR");
  }

  const user = await User.findOne({ email: cleanEmail });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
  }

  const token = issueToken(user);
  return res.status(200).json({
    token,
    user: {
      id: user._id.toString(),
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      role: user.role,
    },
  });
}
