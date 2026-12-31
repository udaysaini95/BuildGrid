import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../../src/config/constants.js";

export function issueJwt({ id = "u1", role = "USER", expiresIn = "1h" } = {}) {
  return jwt.sign({ id, role }, JWT_SECRET, { expiresIn });
}
