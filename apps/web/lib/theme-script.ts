export const THEME_STORAGE_KEY = "omni:theme";

/**
 * Runs before React hydrates (inlined in <head>) so the first paint already has the
 * right theme. Dark is the default when the user hasn't chosen anything.
 */
export const themeBootScript = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}")||"dark";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light";}catch(e){document.documentElement.classList.add("dark");}})();`;

