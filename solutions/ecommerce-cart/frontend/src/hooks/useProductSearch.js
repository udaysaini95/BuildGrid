import { useEffect, useState } from "react";
import { fetchProducts } from "../api/client.js";

export function useProductSearch(initialQuery = "", initialCategory = "") {
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState(initialCategory);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);

    fetchProducts({ q: query, category }, controller.signal)
      .then((data) => {
        if (active && !controller.signal.aborted) {
          setProducts(data.items || []);
        }
      })
      .catch((err) => {
        if (err && err.name === "AbortError") return;
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active && !controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [query, category]);

  return {
    query,
    setQuery,
    category,
    setCategory,
    products,
    loading,
    error,
  };
}
