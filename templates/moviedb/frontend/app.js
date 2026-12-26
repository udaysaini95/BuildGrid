const GENRES = ["Drama", "Mystery", "Sci-Fi", "Thriller"];

let selectedGenre = "";
let activeMovieForReview = null;
let currentMovies = [];

const genreContainer = document.getElementById("genre-chips");
const movieGrid = document.getElementById("movie-grid");
const resultsMeta = document.getElementById("results-meta");
const feedbackBox = document.getElementById("feedback-box");

const qInput = document.getElementById("q-input");
const minYearInput = document.getElementById("min-year");
const maxYearInput = document.getElementById("max-year");

const addModal = document.getElementById("add-modal");
const addError = document.getElementById("add-error");
const reviewsModal = document.getElementById("reviews-modal");
const reviewsTitle = document.getElementById("reviews-title");
const reviewsList = document.getElementById("reviews-list");
const reviewError = document.getElementById("review-error");

function apiUrl(relativePath) {
  return new URL(relativePath, document.baseURI).toString();
}

function showFeedback(message, kind = "ok") {
  if (!message) {
    feedbackBox.style.display = "none";
    return;
  }
  feedbackBox.textContent = message;
  feedbackBox.className = `status-banner ${kind === "err" ? "err" : "ok"}`;
  feedbackBox.style.display = "block";
}

function renderGenres() {
  genreContainer.innerHTML = "";
  for (const g of GENRES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = g;
    btn.className = `genre-chip ${selectedGenre === g ? "active" : ""}`;
    btn.onclick = () => {
      selectedGenre = selectedGenre === g ? "" : g;
      renderGenres();
      void runSearch();
    };
    genreContainer.appendChild(btn);
  }
}

function renderMovies(movies, label) {
  currentMovies = movies;
  resultsMeta.textContent = `${label} · Found ${movies.length} result(s)`;
  movieGrid.innerHTML = "";

  if (movies.length === 0) {
    const empty = document.createElement("div");
    empty.className = "status-banner";
    empty.textContent =
      "No matching films returned by backend API. Inspect backend/controllers/movieController.js if expected results are missing.";
    movieGrid.appendChild(empty);
    return;
  }

  for (const movie of movies) {
    const card = document.createElement("article");
    card.className = "card";
    const castPills = (movie.cast || [])
      .map((c) => `<span class="pill">${escapeHtml(c)}</span>`)
      .join("");
    const genrePills = (movie.genres || [])
      .map((g) => `<span class="pill">${escapeHtml(g)}</span>`)
      .join("");

    card.innerHTML = `
      <div class="poster">
        <span style="font-size:11px;color:#fcd34d;font-weight:700;">★ ${Number(movie.rating ?? 0).toFixed(1)}</span>
        <span style="font-size:11px;color:#cbd5e1;">${escapeHtml(String(movie.releaseYear ?? ""))}</span>
      </div>
      <div class="card-body">
        <h3 class="card-title">${escapeHtml(movie.title)}</h3>
        <div class="pills">${genrePills}</div>
        <div class="meta"><span>Cast: ${escapeHtml((movie.cast || []).join(", ") || "—")}</span></div>
        <div class="pills">${castPills}</div>
        <button type="button" class="btn-ghost review-open-btn" style="margin-top:auto;">
          Reviews (${(movie.reviews || []).length}) & Add Review
        </button>
      </div>
    `;
    card.querySelector(".review-open-btn").onclick = () => openReviewsModal(movie);
    movieGrid.appendChild(card);
  }
}

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadAllMovies() {
  showFeedback("");
  try {
    const res = await fetch(apiUrl("api/movies"));
    const body = await res.json();
    if (!res.ok) {
      showFeedback(body.error || `API returned ${res.status}`, "err");
      renderMovies([], "GET /api/movies failed");
      return;
    }
    renderMovies(body.movies || [], "GET /api/movies");
  } catch (err) {
    showFeedback(err.message || "Failed to reach backend server", "err");
  }
}

async function runSearch() {
  showFeedback("");
  const params = new URLSearchParams();
  if (qInput.value.trim()) params.set("q", qInput.value.trim());
  if (selectedGenre) params.set("genre", selectedGenre);
  if (minYearInput.value.trim()) params.set("minYear", minYearInput.value.trim());
  if (maxYearInput.value.trim()) params.set("maxYear", maxYearInput.value.trim());

  const qs = params.toString();
  const path = qs ? `api/movies/search?${qs}` : "api/movies";

  try {
    const res = await fetch(apiUrl(path));
    const body = await res.json();
    if (!res.ok) {
      showFeedback(body.error || `API returned ${res.status}`, "err");
      return;
    }
    renderMovies(body.movies || [], qs ? `GET /${path}` : "GET /api/movies");
  } catch (err) {
    showFeedback(err.message || "Search request failed", "err");
  }
}

function openReviewsModal(movie) {
  activeMovieForReview = movie;
  reviewsTitle.textContent = `Reviews · ${movie.title}`;
  reviewError.style.display = "none";
  renderReviewsList(movie.reviews || []);
  reviewsModal.classList.add("open");
}

function renderReviewsList(reviews) {
  if (!reviews.length) {
    reviewsList.innerHTML = `<div style="font-size:12px;color:#94a3b8;">No reviews yet.</div>`;
    return;
  }
  reviewsList.innerHTML = reviews
    .map(
      (r) => `
      <div class="review-item">
        <div style="display:flex;justify-content:space-between;font-weight:700;">
          <span>${escapeHtml(r.reviewerName)}</span>
          <span style="color:#fcd34d;">★ ${escapeHtml(String(r.rating))}</span>
        </div>
        <div style="color:#cbd5e1;margin-top:4px;">${escapeHtml(r.comment || "")}</div>
      </div>`
    )
    .join("");
}

document.getElementById("search-form").onsubmit = (e) => {
  e.preventDefault();
  void runSearch();
};

document.getElementById("apply-filters-btn").onclick = () => void runSearch();

document.getElementById("show-all-btn").onclick = () => {
  qInput.value = "";
  selectedGenre = "";
  minYearInput.value = "";
  maxYearInput.value = "";
  renderGenres();
  void loadAllMovies();
};

document.getElementById("clear-filters-btn").onclick = () => {
  qInput.value = "";
  selectedGenre = "";
  minYearInput.value = "";
  maxYearInput.value = "";
  renderGenres();
  void loadAllMovies();
};

document.getElementById("open-add-btn").onclick = () => {
  addError.style.display = "none";
  addModal.classList.add("open");
};
document.getElementById("close-add-btn").onclick = () => addModal.classList.remove("open");
document.getElementById("close-reviews-btn").onclick = () => reviewsModal.classList.remove("open");

document.getElementById("add-movie-form").onsubmit = async (e) => {
  e.preventDefault();
  addError.style.display = "none";
  const fd = new FormData(e.target);
  const rawYear = String(fd.get("releaseYear") || "").trim();
  const payload = {
    title: String(fd.get("title") || "").trim(),
    cast: String(fd.get("cast") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    genres: String(fd.get("genres") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    releaseYear: rawYear === "" ? undefined : Number.isNaN(Number(rawYear)) ? rawYear : Number(rawYear),
    rating: Number(fd.get("rating") || 0),
  };

  try {
    const res = await fetch(apiUrl("api/movies"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) {
      addError.textContent = `HTTP ${res.status}: ${body.error || "Failed to create movie"}`;
      addError.style.display = "block";
      return;
    }
    addModal.classList.remove("open");
    e.target.reset();
    showFeedback(`Created movie "${body.movie?.title}" (HTTP 201)`, "ok");
    await loadAllMovies();
  } catch (err) {
    addError.textContent = err.message || "Request error";
    addError.style.display = "block";
  }
};

document.getElementById("add-review-form").onsubmit = async (e) => {
  e.preventDefault();
  if (!activeMovieForReview) return;
  reviewError.style.display = "none";
  const fd = new FormData(e.target);
  const payload = {
    reviewerName: String(fd.get("reviewerName") || "").trim(),
    rating: Number(fd.get("rating") || 9),
    comment: String(fd.get("comment") || "").trim(),
  };

  try {
    const res = await fetch(apiUrl(`api/movies/${activeMovieForReview._id}/reviews`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) {
      reviewError.textContent = `HTTP ${res.status}: ${body.error || "Failed to add review"}`;
      reviewError.style.display = "block";
      return;
    }
    activeMovieForReview = body.movie;
    renderReviewsList(body.movie.reviews || []);
    e.target.reset();
    await loadAllMovies();
  } catch (err) {
    reviewError.textContent = err.message || "Review failed";
    reviewError.style.display = "block";
  }
};

renderGenres();
void loadAllMovies();
