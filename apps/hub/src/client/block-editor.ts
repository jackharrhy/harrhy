import {
  parseBlocksJson,
  type PageBlock,
  type SiteFeatures,
} from "../shared/sites.ts";

export interface BlockEditorHandle {
  getValue(): string;
  insertImageUrl(url: string, alt?: string): void;
}

function makeBlockId(): string {
  return `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function mountBlockEditor(options: {
  parent: HTMLElement;
  initialValue: string;
  features: SiteFeatures;
  onChange: (json: string) => void;
  onPickAsset: (callback: (url: string, name: string) => void) => void;
}): BlockEditorHandle {
  let blocks: PageBlock[] = parseBlocksJson(options.initialValue);

  const root = document.createElement("div");
  root.className = "teacms-blocks-root";
  options.parent.replaceChildren(root);

  const listEl = document.createElement("div");
  listEl.className = "teacms-blocks-list";
  root.appendChild(listEl);

  const addBar = document.createElement("div");
  addBar.className = "teacms-blocks-add";
  root.appendChild(addBar);

  function emit() {
    options.onChange(JSON.stringify(blocks, null, 2));
  }

  function render() {
    listEl.replaceChildren(
      ...blocks.map((block, idx) => {
        const card = document.createElement("div");
        card.className = "teacms-block-card";

        const head = document.createElement("div");
        head.className = "teacms-block-head";

        const badge = document.createElement("span");
        badge.className = "teacms-block-badge";
        badge.textContent = block.type;
        head.appendChild(badge);

        const actions = document.createElement("div");
        actions.className = "teacms-block-actions";

        const upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.textContent = "↑";
        upBtn.title = "Move up";
        upBtn.disabled = idx === 0;
        upBtn.addEventListener("click", () => {
          if (idx === 0) return;
          [blocks[idx - 1], blocks[idx]] = [blocks[idx]!, blocks[idx - 1]!];
          render();
          emit();
        });

        const downBtn = document.createElement("button");
        downBtn.type = "button";
        downBtn.textContent = "↓";
        downBtn.title = "Move down";
        downBtn.disabled = idx === blocks.length - 1;
        downBtn.addEventListener("click", () => {
          if (idx >= blocks.length - 1) return;
          [blocks[idx + 1], blocks[idx]] = [blocks[idx]!, blocks[idx + 1]!];
          render();
          emit();
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.textContent = "×";
        delBtn.title = "Remove block";
        delBtn.dataset.danger = "true";
        delBtn.addEventListener("click", () => {
          blocks.splice(idx, 1);
          render();
          emit();
        });

        actions.appendChild(upBtn);
        actions.appendChild(downBtn);
        actions.appendChild(delBtn);
        head.appendChild(actions);
        card.appendChild(head);

        const body = document.createElement("div");
        body.className = "teacms-block-body";

        if (block.type === "heading") {
          const row = document.createElement("div");
          row.className = "teacms-block-row";

          const lvl = document.createElement("select");
          for (const n of [1, 2, 3]) {
            const opt = document.createElement("option");
            opt.value = String(n);
            opt.textContent = `H${n}`;
            opt.selected = (block.level ?? 2) === n;
            lvl.appendChild(opt);
          }
          lvl.addEventListener("change", () => {
            block.level = Number(lvl.value);
            emit();
          });

          const inp = document.createElement("input");
          inp.type = "text";
          inp.value = block.text ?? "";
          inp.placeholder = "Heading text…";
          inp.addEventListener("input", () => {
            block.text = inp.value;
            emit();
          });

          row.appendChild(lvl);
          row.appendChild(inp);
          body.appendChild(row);
        } else if (block.type === "text") {
          const ta = document.createElement("textarea");
          ta.rows = 3;
          ta.value = block.text ?? "";
          ta.placeholder = "Write paragraph…";
          ta.addEventListener("input", () => {
            block.text = ta.value;
            emit();
          });
          body.appendChild(ta);
        } else if (block.type === "html") {
          const ta = document.createElement("textarea");
          ta.rows = 4;
          ta.value = block.html ?? "";
          ta.placeholder = "<p>Rich HTML block…</p>";
          ta.addEventListener("input", () => {
            block.html = ta.value;
            emit();
          });
          body.appendChild(ta);
        } else if (block.type === "riso") {
          const info = document.createElement("div");
          info.className = "teacms-block-row";
          info.textContent = "Interactive Riso Color Swatches (9 inks)";
          body.appendChild(info);
        } else if (block.type === "image") {
          if (block.src) {
            const thumb = document.createElement("img");
            thumb.src = block.src;
            thumb.alt = block.alt ?? "";
            thumb.className = "teacms-block-thumb";
            body.appendChild(thumb);
          }

          const urlRow = document.createElement("div");
          urlRow.className = "teacms-block-row";

          const srcInp = document.createElement("input");
          srcInp.type = "text";
          srcInp.value = block.src ?? "";
          srcInp.placeholder = "Image URL or pick from Assets…";
          srcInp.addEventListener("input", () => {
            block.src = srcInp.value;
            emit();
          });

          const pickBtn = document.createElement("button");
          pickBtn.type = "button";
          pickBtn.className = "teacms-block-btn";
          pickBtn.textContent = "Assets…";
          pickBtn.addEventListener("click", () => {
            options.onPickAsset((url, name) => {
              block.src = url;
              if (!block.alt) block.alt = name;
              render();
              emit();
            });
          });
          urlRow.appendChild(srcInp);
          urlRow.appendChild(pickBtn);
          body.appendChild(urlRow);

          const metaRow = document.createElement("div");
          metaRow.className = "teacms-block-row";

          const capInp = document.createElement("input");
          capInp.type = "text";
          capInp.value = block.caption ?? "";
          capInp.placeholder = "Caption (optional)";
          capInp.addEventListener("input", () => {
            block.caption = capInp.value;
            emit();
          });

          const wWrap = document.createElement("label");
          wWrap.className = "teacms-block-inline-label";
          const wVal = document.createElement("span");
          wVal.textContent = `${block.width ?? 420}px`;
          const wRange = document.createElement("input");
          wRange.type = "range";
          wRange.min = "140";
          wRange.max = "760";
          wRange.step = "10";
          wRange.value = String(block.width ?? 420);
          wRange.addEventListener("input", () => {
            block.width = Number(wRange.value);
            wVal.textContent = `${block.width}px`;
            emit();
          });
          wWrap.appendChild(wRange);
          wWrap.appendChild(wVal);
          metaRow.appendChild(capInp);
          metaRow.appendChild(wWrap);
          body.appendChild(metaRow);

          if (options.features.adornments || options.features.riso) {
            const fxRow = document.createElement("div");
            fxRow.className = "teacms-block-row";

            if (options.features.adornments) {
              const adLabel = document.createElement("label");
              adLabel.className = "teacms-block-inline-label";
              adLabel.textContent = "Adornment";
              const adSelect = document.createElement("select");
              for (const opt of [
                { value: "", label: "None" },
                { value: "tape", label: "Tape corners" },
                { value: "frame", label: "Gold frame" },
                { value: "stamp", label: "Star stamp" },
                { value: "polaroid", label: "Polaroid" },
              ]) {
                const o = document.createElement("option");
                o.value = opt.value;
                o.textContent = opt.label;
                o.selected = (block.adornment ?? "") === opt.value;
                adSelect.appendChild(o);
              }
              adSelect.addEventListener("change", () => {
                block.adornment = adSelect.value as PageBlock["adornment"];
                emit();
              });
              adLabel.appendChild(adSelect);
              fxRow.appendChild(adLabel);
            }

            if (options.features.riso) {
              const risoLabel = document.createElement("label");
              risoLabel.className = "teacms-block-inline-label";
              const risoCheck = document.createElement("input");
              risoCheck.type = "checkbox";
              risoCheck.checked = Boolean(block.riso);
              risoCheck.addEventListener("change", () => {
                block.riso = risoCheck.checked;
                emit();
              });
              const span = document.createElement("span");
              span.textContent = "Riso print";
              risoLabel.appendChild(risoCheck);
              risoLabel.appendChild(span);
              fxRow.appendChild(risoLabel);
            }

            body.appendChild(fxRow);

            if (options.features.adornments) {
              const layers = block.adornments ?? [];
              const layerWrap = document.createElement("div");
              layerWrap.style.display = "flex";
              layerWrap.style.flexDirection = "column";
              layerWrap.style.gap = "0.35rem";

              layers.forEach((layer, lIdx) => {
                const lRow = document.createElement("div");
                lRow.className = "teacms-block-row";

                const mini = document.createElement("img");
                mini.src = layer.src;
                mini.alt = "";
                mini.style.width = "26px";
                mini.style.height = "26px";
                mini.style.objectFit = "contain";
                mini.style.borderRadius = "4px";
                mini.style.background = "rgb(255 255 255 / 0.08)";

                const styleInp = document.createElement("input");
                styleInp.type = "text";
                styleInp.value = layer.style ?? "";
                styleInp.placeholder =
                  "position:absolute; top:-20px; right:-20px; width:120px;";
                styleInp.addEventListener("input", () => {
                  layer.style = styleInp.value;
                  emit();
                });

                const rmBtn = document.createElement("button");
                rmBtn.type = "button";
                rmBtn.className = "teacms-block-btn";
                rmBtn.textContent = "×";
                rmBtn.title = "Remove adornment layer";
                rmBtn.addEventListener("click", () => {
                  layers.splice(lIdx, 1);
                  block.adornments = layers;
                  render();
                  emit();
                });

                lRow.appendChild(mini);
                lRow.appendChild(styleInp);
                lRow.appendChild(rmBtn);
                layerWrap.appendChild(lRow);
              });

              const addLayerBtn = document.createElement("button");
              addLayerBtn.type = "button";
              addLayerBtn.className = "teacms-block-btn";
              addLayerBtn.textContent = `+ Adornment layer (${layers.length})`;
              addLayerBtn.style.alignSelf = "flex-start";
              addLayerBtn.addEventListener("click", () => {
                options.onPickAsset((url) => {
                  block.adornments = [
                    ...(block.adornments ?? []),
                    {
                      src: url,
                      style:
                        "position:absolute;top:-16px;right:-16px;width:96px;",
                    },
                  ];
                  render();
                  emit();
                });
              });
              layerWrap.appendChild(addLayerBtn);
              body.appendChild(layerWrap);
            }
          }
        } else if (block.type === "embed") {
          const metaRow = document.createElement("div");
          metaRow.className = "teacms-block-row";

          const titleInp = document.createElement("input");
          titleInp.type = "text";
          titleInp.value = block.title ?? "";
          titleInp.placeholder = "Recording / video title (optional)";
          titleInp.addEventListener("input", () => {
            block.title = titleInp.value;
            emit();
          });

          const creditInp = document.createElement("input");
          creditInp.type = "text";
          creditInp.value = block.credit ?? "";
          creditInp.placeholder = "Performers / credit (optional)";
          creditInp.addEventListener("input", () => {
            block.credit = creditInp.value;
            emit();
          });

          metaRow.appendChild(titleInp);
          metaRow.appendChild(creditInp);
          body.appendChild(metaRow);

          const urlInp = document.createElement("input");
          urlInp.type = "url";
          urlInp.value = block.url ?? "";
          urlInp.placeholder =
            "SoundCloud, Bandcamp, YouTube, or Vimeo embed URL…";
          urlInp.addEventListener("input", () => {
            block.url = urlInp.value;
            emit();
          });
          body.appendChild(urlInp);
        } else if (block.type === "divider") {
          const hr = document.createElement("hr");
          body.appendChild(hr);
        }

        card.appendChild(body);
        return card;
      }),
    );
  }

  const addItems: Array<[string, () => PageBlock]> = [
    [
      "+ Heading",
      () => ({ id: makeBlockId(), type: "heading", level: 2, text: "" }),
    ],
    ["+ Text", () => ({ id: makeBlockId(), type: "text", text: "" })],
    [
      "+ Image",
      () => ({
        id: makeBlockId(),
        type: "image",
        src: "",
        width: 420,
        adornment: options.features.adornments ? "tape" : "",
        riso: false,
      }),
    ],
    ["+ Embed", () => ({ id: makeBlockId(), type: "embed", url: "" })],
    ...(options.features.riso
      ? ([["+ Riso", () => ({ id: makeBlockId(), type: "riso" })]] as Array<
          [string, () => PageBlock]
        >)
      : []),
    ["+ Divider", () => ({ id: makeBlockId(), type: "divider" })],
  ];
  for (const [label, factory] of addItems) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "teacms-block-btn";
    btn.textContent = label;
    btn.addEventListener("click", () => {
      blocks.push(factory());
      render();
      emit();
    });
    addBar.appendChild(btn);
  }

  render();

  return {
    getValue() {
      return JSON.stringify(blocks, null, 2);
    },
    insertImageUrl(url: string, alt?: string) {
      blocks.push({
        id: makeBlockId(),
        type: "image",
        src: url,
        alt,
        width: 420,
        adornment: options.features.adornments ? "tape" : "",
        riso: false,
      });
      render();
      emit();
    },
  };
}
