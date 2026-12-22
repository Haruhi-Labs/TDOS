// 通用自定义下拉选择器：保留原生 <select> 负责收起态外观与状态同步，
// 叠加透明触发层与沿用主菜单视觉的弹出列表，避免展开时退回系统原生菜单样式。
interface CustomSelectOptions {
  signal?: AbortSignal;
  listId?: string;
  optionIdPrefix?: string;
  triggerClassName?: string;
  listClassName?: string;
  optionClassName?: string;
  onChoose?: ((choice: { changed: boolean; restoreFocus: boolean; value: string; index: number }) => void) | null;
}

export function enhanceCustomSelect(dropdown: HTMLElement | null, {
  signal,
  listId,
  optionIdPrefix,
  triggerClassName = "",
  listClassName = "",
  optionClassName = "",
  onChoose = null,
}: CustomSelectOptions = {}) {
  if (!dropdown) return null;
  const select = dropdown.querySelector("select")!;
  if (!select) return null;

  const baseId = listId || `${select.id || "custom-select"}-options`;
  const rowPrefix = optionIdPrefix || `${select.id || "custom-select"}-option`;

  const trigger = document.createElement("div");
  trigger.className = ["ui-select-trigger", triggerClassName].filter(Boolean).join(" ");
  trigger.tabIndex = 0;
  trigger.setAttribute("role", "combobox");
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-controls", baseId);
  trigger.setAttribute("aria-expanded", "false");

  const list = document.createElement("div");
  list.id = baseId;
  list.className = ["ui-select-options", listClassName].filter(Boolean).join(" ");
  list.setAttribute("role", "listbox");
  list.hidden = true;

  dropdown.append(trigger, list);
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");
  dropdown.classList.add("ui-select-dropdown", "is-enhanced");

  let rows: HTMLDivElement[] = [];
  let activeIndex = -1;
  let lastOptionSignature = "";

  function isInteractive() {
    return !select.disabled && rows.length > 0;
  }

  function enabledIndexNear(start: number, step: 1 | -1) {
    if (!rows.length) return -1;
    const total = rows.length;
    for (let offset = 0; offset < total; offset += 1) {
      const index = ((start + step * offset) % total + total) % total;
      if (!select.options[index]?.disabled) return index;
    }
    return -1;
  }

  function activate(index: number) {
    if (!rows.length) {
      activeIndex = -1;
      trigger.removeAttribute("aria-activedescendant");
      return;
    }
    const target = enabledIndexNear(index, 1);
    if (target < 0) return;
    activeIndex = target;
    rows.forEach((row, i) => row.classList.toggle("is-active", i === activeIndex));
    trigger.setAttribute("aria-activedescendant", rows[activeIndex].id);
  }

  function close() {
    list.hidden = true;
    dropdown!.classList.remove("is-open");
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-activedescendant");
  }

  function open() {
    sync();
    if (!isInteractive()) return;
    list.hidden = false;
    dropdown!.classList.add("is-open");
    trigger.setAttribute("aria-expanded", "true");
    activate(select.selectedIndex >= 0 ? select.selectedIndex : 0);
  }

  function choose(index: number, restoreFocus: boolean) {
    const option = select.options[index];
    if (!option || option.disabled) return;
    const changed = select.selectedIndex !== index;
    select.selectedIndex = index;
    sync();
    close();
    if (changed) {
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (typeof onChoose === "function") {
      onChoose({ changed, restoreFocus, value: select.value, index });
    }
  }

  function rebuildRows() {
    const options = Array.from(select.options);
    list.textContent = "";
    rows = options.map((option, index) => {
      const row = document.createElement("div");
      const safeKey = String(option.value || index).replace(/[^a-zA-Z0-9_-]/g, "_");
      row.id = `${rowPrefix}-${safeKey}`;
      row.className = ["ui-select-option", optionClassName].filter(Boolean).join(" ");
      row.dataset.optionIndex = String(index);
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === select.selectedIndex));
      if (option.disabled) {
        row.setAttribute("aria-disabled", "true");
      }
      row.textContent = option.textContent;
      list.append(row);
      return row;
    });
  }

  function sync() {
    const options = Array.from(select.options);
    const label = select.getAttribute("aria-label") || "";
    if (label) {
      trigger.setAttribute("aria-label", label);
      list.setAttribute("aria-label", label);
    }
    const labelledBy = select.getAttribute("aria-labelledby");
    if (labelledBy) {
      trigger.setAttribute("aria-labelledby", labelledBy);
    }

    const signature = options
      .map((opt) => `${opt.value}\u0000${opt.textContent}\u0000${opt.disabled ? 1 : 0}`)
      .join("\u0001");
    if (signature !== lastOptionSignature) {
      lastOptionSignature = signature;
      rebuildRows();
    }

    const selectedIndex = select.selectedIndex;
    const currentOption = selectedIndex >= 0 ? options[selectedIndex] : null;
    trigger.textContent = currentOption ? currentOption.textContent : "";
    rows.forEach((row, index) => {
      row.setAttribute("aria-selected", String(index === selectedIndex));
    });

    const disabled = !isInteractive();
    dropdown!.classList.toggle("is-disabled", disabled);
    trigger.setAttribute("aria-disabled", String(disabled));
    trigger.tabIndex = disabled ? -1 : 0;
    if (disabled && !list.hidden) {
      close();
    }
  }

  list.addEventListener("pointerdown", (event) => event.preventDefault(), { signal });
  list.addEventListener("pointerover", (event) => {
    const row = event.target instanceof Element ? event.target.closest<HTMLDivElement>("[data-option-index]") : null;
    if (!row || !list.contains(row)) return;
    const index = Number(row.dataset.optionIndex);
    if (!Number.isNaN(index) && !select.options[index]?.disabled) {
      activate(index);
    }
  }, { signal });
  list.addEventListener("click", (event) => {
    const row = event.target instanceof Element ? event.target.closest<HTMLDivElement>("[data-option-index]") : null;
    if (!row || !list.contains(row)) return;
    const index = Number(row.dataset.optionIndex);
    if (!Number.isNaN(index)) {
      choose(index, false);
    }
  }, { signal });

  trigger.addEventListener("click", () => {
    if (!isInteractive()) return;
    if (list.hidden) open();
    else close();
  }, { signal });

  trigger.addEventListener("keydown", (event) => {
    if (!isInteractive()) return;
    event.stopPropagation();
    if (event.key === "Tab") {
      close();
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End", "Enter", " ", "Escape"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Escape") {
        close();
      } else if (event.key === "Enter" || event.key === " ") {
        if (list.hidden) open();
        else if (activeIndex >= 0) choose(activeIndex, true);
      } else {
        const wasClosed = list.hidden;
        if (wasClosed) open();
        if (event.key === "Home") {
          activate(0);
        } else if (event.key === "End") {
          const lastEnabled = enabledIndexNear(rows.length - 1, -1);
          if (lastEnabled >= 0) activate(lastEnabled);
        } else if (!wasClosed) {
          const step = event.key === "ArrowDown" ? 1 : -1;
          const next = enabledIndexNear(activeIndex + step, step);
          if (next >= 0) activate(next);
        }
      }
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const options = Array.from(select.options);
      const needle = event.key.toLowerCase();
      const index = options.findIndex((option) => !option.disabled && option.textContent.toLowerCase().startsWith(needle));
      if (index >= 0) {
        event.preventDefault();
        if (list.hidden) open();
        activate(index);
      }
    }
  }, { signal });

  select.addEventListener("change", sync, { signal });
  dropdown.addEventListener("focusout", (event) => {
    if (!dropdown.contains(event.relatedTarget as Node | null)) close();
  }, { signal });
  document.addEventListener("pointerdown", (event) => {
    if (!dropdown.contains(event.target as Node | null)) close();
  }, { signal });
  window.addEventListener("blur", close, { signal });

  sync();

  return { sync, open, close, trigger, list };
}
