import { useEffect, useState } from "react";
import { fetchProducts } from "../api/client.js";

export function useProductSearch(initialQuery = "", initialCategory = "") {
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState(initialCategory);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // BUG 1: Including products.length in the dependency array causes repeated redundant API calls
  // whenever search results transition from empty to populated.
  // BUG 2: Does not use AbortController or sequence tracking, so slower older responses overwrite newer searches!
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    fetchProducts({ q: query, category })
      .then((data) => {
        if (active) setProducts(data.items || []);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [query, category, products.length]);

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
