import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Search } from "lucide-react";
import { useNavigate } from "react-router";
import { describeQuery } from "../pages/users/logic";
import { searchOptions } from "./navigation";

/** Console-wide search (Ctrl K): jump to a page, or look a text up in Users or Jobs. */
export function SearchBar() {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const options = searchOptions(text);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault(); // some browsers put Ctrl K in their own address bar
        inputRef.current?.focus();
        inputRef.current?.select();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) listRef.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  function close() {
    setOpen(false);
    setActive(0);
  }

  function go(to: string) {
    setText("");
    close();
    inputRef.current?.blur(); // so one-key shortcuts on the next page work at once
    void navigate(to);
  }

  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.nativeEvent.isComposing) return; // Enter that only confirms an Indic keyboard suggestion
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (options.length) setActive((active + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (e.key === "Enter" && open && options[active]) {
      e.preventDefault();
      go(options[active].to);
    } else if (e.key === "Escape") {
      if (open) close();
      else setText("");
    }
  }

  return (
    <div className="search-bar" role="search">
      <Search size={18} aria-hidden />
      <input
        ref={inputRef}
        role="combobox"
        aria-label="Search the console"
        aria-expanded={open}
        aria-controls="console-search-list"
        aria-autocomplete="list"
        aria-activedescendant={open && options[active] ? `console-search-${active}` : undefined}
        placeholder="Search users, jobs or pages"
        autoComplete="off"
        maxLength={80}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      <kbd aria-hidden>Ctrl K</kbd>
      {open && (
        // preventDefault keeps the focus in the box, so a click lands before onBlur closes the list
        <div className="search-panel" onMouseDown={(e) => e.preventDefault()}>
          <div id="console-search-list" role="listbox" aria-label="Results" ref={listRef}>
            {options.map(({ to, label, icon: Icon }, i) => (
              <div
                key={to}
                id={`console-search-${i}`}
                role="option"
                aria-selected={i === active}
                className="search-option"
                onMouseMove={() => setActive(i)}
                onClick={() => go(to)}
              >
                <Icon size={16} aria-hidden />
                {label}
              </div>
            ))}
          </div>
          {options.length === 0 && <p className="search-hint">{describeQuery(text).hint}</p>}
        </div>
      )}
    </div>
  );
}
