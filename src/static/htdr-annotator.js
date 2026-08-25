;(function () {
  if (typeof window !== "undefined") {
    window.process = window.process || { env: { NODE_ENV: "production" } }
  }
  if (window.__HTDR_ANNOTATOR_LOADED__) return
  window.__HTDR_ANNOTATOR_LOADED__ = true

  function getDocId() {
    const metaTag = document.querySelector('meta[name="htdr-doc-id"]')
    if (metaTag && metaTag.getAttribute("content")) {
      return metaTag.getAttribute("content")
    }

    const docAttr = document.documentElement.dataset.docId || document.body.dataset.docId
    if (docAttr) return docAttr

    const match = window.location.pathname.match(/\/read\/([^/]+)/)
    if (match && match[1]) return match[1]

    if (
      typeof window.__HTDR_DATA__ !== "undefined" &&
      window.__HTDR_DATA__ &&
      window.__HTDR_DATA__.metadata &&
      window.__HTDR_DATA__.metadata.id
    ) {
      return window.__HTDR_DATA__.metadata.id
    }

    return null
  }

  function createStatusWidget() {
    const widget = document.createElement("div")
    widget.id = "htdr-status-badge"
    widget.style.cssText = `
      position: fixed;
      bottom: 16px;
      right: 16px;
      z-index: 999999;
      background: rgba(24, 24, 27, 0.92);
      color: #f4f4f5;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12px;
      padding: 6px 12px;
      border-radius: 9999px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
      backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      gap: 8px;
      user-select: none;
      transition: all 0.2s ease;
      border: 1px solid rgba(255, 255, 255, 0.1);
    `

    const dot = document.createElement("span")
    dot.style.cssText = `
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #10b981;
      display: inline-block;
      transition: background-color 0.2s ease;
    `

    const label = document.createElement("span")
    label.textContent = "htdr: ready"

    widget.appendChild(dot)
    widget.appendChild(label)
    document.body.appendChild(widget)

    return {
      setStatus(text, color = "#10b981") {
        label.textContent = text
        dot.style.backgroundColor = color
      },
    }
  }

  function createHypothesisPopup(anno, onSaveSync) {
    const popup = document.createElement("div")
    popup.id = "htdr-annotation-popup"
    popup.style.cssText = `
      position: absolute;
      z-index: 1000000;
      display: none;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      border-radius: 8px;
      background: #18181b;
      color: #f4f4f5;
      border: 1px solid rgba(255, 255, 255, 0.15);
      transition: opacity 0.15s ease, transform 0.15s ease;
    `
    document.body.appendChild(popup)

    let activeAnnotation = null
    let isEditing = false

    function hide() {
      popup.style.display = "none"
      popup.innerHTML = ""
      activeAnnotation = null
      isEditing = false
    }

    function positionAtRect(rect) {
      popup.style.display = "block"
      popup.style.visibility = "hidden"
      const popupRect = popup.getBoundingClientRect()
      popup.style.visibility = "visible"

      const scrollX = window.scrollX || window.pageXOffset
      const scrollY = window.scrollY || window.pageYOffset

      let top = rect.top + scrollY - popupRect.height - 8
      if (rect.top < popupRect.height + 16) {
        top = rect.bottom + scrollY + 8
      }

      let left = rect.left + scrollX + (rect.width / 2) - (popupRect.width / 2)
      if (left < 10) left = 10
      if (left + popupRect.width > window.innerWidth - 10) {
        left = window.innerWidth - popupRect.width - 10
      }

      popup.style.top = `${Math.max(0, top)}px`
      popup.style.left = `${Math.max(0, left)}px`
    }

    function showToolbar(annotation, rect) {
      activeAnnotation = annotation
      isEditing = false

      popup.innerHTML = `
        <div style="display: flex; align-items: center; padding: 3px; gap: 2px;">
          <button id="htdr-btn-highlight" title="Highlight" aria-label="Highlight" style="background: transparent; border: none; padding: 6px; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.15s;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#facc15" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>
          </button>
          <div style="width: 1px; height: 16px; background: rgba(255,255,255,0.15);"></div>
          <button id="htdr-btn-annotate" title="Annotate" aria-label="Annotate" style="background: transparent; border: none; padding: 6px; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.15s;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/></svg>
          </button>
        </div>
      `

      const btnHighlight = popup.querySelector("#htdr-btn-highlight")
      const btnAnnotate = popup.querySelector("#htdr-btn-annotate")

      btnHighlight.onmouseover = () => btnHighlight.style.background = "rgba(255,255,255,0.14)"
      btnHighlight.onmouseout = () => btnHighlight.style.background = "transparent"
      btnAnnotate.onmouseover = () => btnAnnotate.style.background = "rgba(255,255,255,0.14)"
      btnAnnotate.onmouseout = () => btnAnnotate.style.background = "transparent"

      btnHighlight.onclick = (e) => {
        e.stopPropagation()
        hide()
        onSaveSync()
      }

      btnAnnotate.onclick = (e) => {
        e.stopPropagation()
        showNoteEditor(annotation, rect, "")
      }

      positionAtRect(rect)
    }

    function showNoteEditor(annotation, rect, initialText = "") {
      activeAnnotation = annotation
      isEditing = true

      popup.innerHTML = `
        <div style="padding: 10px; width: 260px; display: flex; flex-direction: column; gap: 8px;">
          <textarea id="htdr-note-input" rows="3" placeholder="Add a note or comment..." style="width: 100%; box-sizing: border-box; background: #27272a; border: 1px solid rgba(255,255,255,0.15); border-radius: 6px; color: #f4f4f5; font-family: inherit; font-size: 13px; padding: 8px; resize: vertical; outline: none; transition: border-color 0.15s;"></textarea>
          <div style="display: flex; justify-content: flex-end; align-items: center; gap: 6px;">
            <button id="htdr-btn-cancel" title="Cancel" aria-label="Cancel" style="background: transparent; border: none; padding: 6px; border-radius: 5px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.15s;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
            </button>
            <button id="htdr-btn-save" title="Save" aria-label="Save" style="background: #2563eb; border: none; padding: 6px 10px; border-radius: 5px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.15s;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
            </button>
          </div>
        </div>
      `

      const textarea = popup.querySelector("#htdr-note-input")
      textarea.value = initialText
      textarea.onfocus = () => textarea.style.borderColor = "#3b82f6"
      textarea.onblur = () => textarea.style.borderColor = "rgba(255,255,255,0.15)"

      const btnCancel = popup.querySelector("#htdr-btn-cancel")
      const btnSave = popup.querySelector("#htdr-btn-save")

      btnCancel.onmouseover = () => btnCancel.style.background = "rgba(255,255,255,0.1)"
      btnCancel.onmouseout = () => btnCancel.style.background = "transparent"
      btnSave.onmouseover = () => btnSave.style.background = "#1d4ed8"
      btnSave.onmouseout = () => btnSave.style.background = "#2563eb"

      btnCancel.onclick = (e) => {
        e.stopPropagation()
        hide()
      }

      function saveNote() {
        const val = textarea.value.trim()
        const bodies = (annotation.bodies || []).filter((b) =>
          b.purpose !== "commenting" && b.purpose !== "highlighting"
        )
        if (val.length > 0) {
          bodies.push({
            type: "TextualBody",
            value: val,
            purpose: "commenting",
          })
        }
        annotation.bodies = bodies

        try {
          if (anno.state && anno.state.store && anno.state.store.updateAnnotation) {
            anno.state.store.updateAnnotation(annotation)
          }
        } catch {
          // ignore
        }

        hide()
        onSaveSync()
      }

      btnSave.onclick = (e) => {
        e.stopPropagation()
        saveNote()
      }

      textarea.onkeydown = (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault()
          saveNote()
        } else if (e.key === "Escape") {
          e.preventDefault()
          hide()
        }
      }

      positionAtRect(rect)
      setTimeout(() => textarea.focus(), 50)
    }

    function showViewNote(annotation, rect) {
      activeAnnotation = annotation
      isEditing = false

      const noteBody = (annotation.bodies || []).find((b) =>
        b.purpose === "commenting" || (b.type === "TextualBody" && b.value)
      )
      const noteText = noteBody ? noteBody.value : ""

      popup.innerHTML = `
        <div style="padding: 8px 10px; max-width: 260px; display: flex; flex-direction: column; gap: 6px;">
          ${
        noteText
          ? `<div style="font-size: 13px; line-height: 1.4; color: #f4f4f5; white-space: pre-wrap; word-break: break-word;">${
            escapeHtml(noteText)
          }</div>`
          : `<div style="font-size: 12px; color: #a1a1aa; font-style: italic;">Highlight</div>`
      }
          <div style="display: flex; justify-content: flex-end; align-items: center; gap: 4px; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 4px;">
            <button id="htdr-btn-edit" title="${
        noteText ? "Edit Note" : "Add Note"
      }" aria-label="Edit Note" style="background: transparent; border: none; padding: 5px; border-radius: 4px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.15s;">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/></svg>
            </button>
            <button id="htdr-btn-delete" title="Delete" aria-label="Delete" style="background: transparent; border: none; padding: 5px; border-radius: 4px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.15s;">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>
          </div>
        </div>
      `

      const btnEdit = popup.querySelector("#htdr-btn-edit")
      const btnDelete = popup.querySelector("#htdr-btn-delete")

      btnEdit.onmouseover = () => btnEdit.style.background = "rgba(255,255,255,0.12)"
      btnEdit.onmouseout = () => btnEdit.style.background = "transparent"
      btnDelete.onmouseover = () => btnDelete.style.background = "rgba(239,68,68,0.15)"
      btnDelete.onmouseout = () => btnDelete.style.background = "transparent"

      btnEdit.onclick = (e) => {
        e.stopPropagation()
        showNoteEditor(annotation, rect, noteText)
      }

      btnDelete.onclick = (e) => {
        e.stopPropagation()
        try {
          if (anno.state && anno.state.store && anno.state.store.deleteAnnotation) {
            anno.state.store.deleteAnnotation(annotation.id)
          } else if (anno.removeAnnotation) {
            anno.removeAnnotation(annotation.id)
          }
        } catch (err) {
          console.warn("[htdr] Delete annotation error:", err)
        }
        hide()
        onSaveSync()
      }

      positionAtRect(rect)
    }

    function escapeHtml(str) {
      return str.replace(/[&<>'"]/g, (tag) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "'": "&#39;",
        '"': "&quot;",
      }[tag] || tag))
    }

    document.addEventListener("mousedown", (e) => {
      if (!popup.contains(e.target)) {
        if (!isEditing) {
          hide()
        }
      }
    })

    return {
      showToolbar,
      showNoteEditor,
      showViewNote,
      hide,
      isOpen: () => popup.style.display !== "none",
    }
  }

  async function initAnnotator() {
    if (typeof RecogitoJS === "undefined" || !RecogitoJS.createTextAnnotator) {
      console.warn("[htdr] RecogitoJS library not found.")
      return
    }

    const docId = getDocId()
    const isHttp = window.location.protocol.startsWith("http")
    const container =
      document.querySelector("article") ||
      document.querySelector(".ltx_document") ||
      document.querySelector(".arxiv-article") ||
      document.querySelector("main") ||
      document.body

    const statusWidget = createStatusWidget()

    const anno = RecogitoJS.createTextAnnotator(container, {
      annotatingEnabled: true,
    })

    let debounceTimer = null

    // Serialize annotations adhering strictly to W3C Web Annotation Data Model
    function serializeAnnotations(rawAnnotations) {
      const source = window.location.href
      return rawAnnotations.map((a) => {
        if (typeof RecogitoJS.serializeW3CTextAnnotation === "function") {
          try {
            return RecogitoJS.serializeW3CTextAnnotation(a, source, container)
          } catch {
            return a
          }
        }
        return a
      })
    }

    // Load W3C Web Annotations into Recogito
    function loadAnnotationsIntoAnnotator(annotationsList) {
      if (!Array.isArray(annotationsList) || annotationsList.length === 0) return 0
      let loaded = 0
      for (const item of annotationsList) {
        try {
          if (item["@context"] && typeof RecogitoJS.parseW3CTextAnnotation === "function") {
            const res = RecogitoJS.parseW3CTextAnnotation(item)
            if (res.parsed) {
              anno.addAnnotation(res.parsed)
              loaded++
              continue
            }
          }
          anno.addAnnotation(item)
          loaded++
        } catch (e) {
          console.warn("[htdr] Error parsing/adding annotation:", e, item)
        }
      }
      return loaded
    }

    async function syncToServer() {
      if (!isHttp || !docId) return

      statusWidget.setStatus("Saving annotations...", "#f59e0b")
      try {
        const rawAnnotations = anno.getAnnotations()
        const w3cPayload = serializeAnnotations(rawAnnotations)

        const res = await fetch(`/api/annotations/${encodeURIComponent(docId)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(w3cPayload),
        })

        if (!res.ok) throw new Error(`HTTP error ${res.status}`)
        const data = await res.json()
        const count = data.count ?? w3cPayload.length
        statusWidget.setStatus(
          `htdr: ${count} annotation${count === 1 ? "" : "s"} synced`,
          "#10b981",
        )
      } catch (err) {
        console.error("[htdr] Failed to save annotations:", err)
        statusWidget.setStatus("htdr: save failed", "#ef4444")
      }
    }

    function queueSync() {
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(syncToServer, 300)
    }

    const hypothesisPopup = createHypothesisPopup(anno, () => queueSync())

    // When a new selection is made -> show minimal icon toolbar
    anno.on("createAnnotation", (annotation) => {
      const sel = window.getSelection()
      let rect = null
      if (sel && sel.rangeCount > 0) {
        rect = sel.getRangeAt(0).getBoundingClientRect()
      }
      if (!rect || rect.width === 0) {
        const firstRange = annotation.target?.selector?.[0]?.range
        if (firstRange) rect = firstRange.getBoundingClientRect()
      }
      if (rect) {
        hypothesisPopup.showToolbar(annotation, rect)
      }
      queueSync()
    })

    // When an existing annotation is clicked -> show view/edit
    anno.on("clickAnnotation", (annotation, originalEvent) => {
      let rect = null
      if (originalEvent && originalEvent.target) {
        rect = originalEvent.target.getBoundingClientRect()
      }
      if (!rect || rect.width === 0) {
        const firstRange = annotation.target?.selector?.[0]?.range
        if (firstRange) rect = firstRange.getBoundingClientRect()
      }
      if (rect) {
        hypothesisPopup.showViewNote(annotation, rect)
      }
    })

    anno.on("updateAnnotation", () => queueSync())
    anno.on("deleteAnnotation", () => queueSync())

    // Initial load
    if (isHttp && docId) {
      statusWidget.setStatus("Loading annotations...", "#60a5fa")
      try {
        const res = await fetch(`/api/annotations/${encodeURIComponent(docId)}`)
        if (res.ok) {
          const data = await res.json()
          const count = loadAnnotationsIntoAnnotator(data)
          statusWidget.setStatus(
            `htdr: ${count} annotation${count === 1 ? "" : "s"} synced`,
            "#10b981",
          )
        }
      } catch (err) {
        console.warn("[htdr] Could not load initial annotations from API:", err)
        if (
          typeof window.__HTDR_DATA__ !== "undefined" &&
          window.__HTDR_DATA__ &&
          Array.isArray(window.__HTDR_DATA__.annotations)
        ) {
          const count = loadAnnotationsIntoAnnotator(window.__HTDR_DATA__.annotations)
          statusWidget.setStatus(
            `htdr: ${count} annotation${count === 1 ? "" : "s"} loaded (offline)`,
            "#9ca3af",
          )
        } else {
          statusWidget.setStatus("htdr: offline mode", "#9ca3af")
        }
      }
    } else if (window.location.protocol === "file:") {
      statusWidget.setStatus("htdr: standalone view (file://)", "#9ca3af")
      if (
        typeof window.__HTDR_DATA__ !== "undefined" &&
        window.__HTDR_DATA__ &&
        Array.isArray(window.__HTDR_DATA__.annotations)
      ) {
        const count = loadAnnotationsIntoAnnotator(window.__HTDR_DATA__.annotations)
        statusWidget.setStatus(
          `htdr: ${count} annotation${count === 1 ? "" : "s"} loaded (offline)`,
          "#9ca3af",
        )
      } else {
        try {
          const res = await fetch("./htdr-data.js")
          if (res.ok) {
            const text = await res.text()
            const header = "window.__HTDR_DATA__ ="
            const jsonStr = text.trim().startsWith(header)
              ? text.trim().slice(header.length).trim().replace(/;\s*$/, "")
              : text.trim().replace(/;\s*$/, "")
            const data = JSON.parse(jsonStr)
            if (data && Array.isArray(data.annotations)) {
              loadAnnotationsIntoAnnotator(data.annotations)
            }
          }
        } catch {
        // file:// fetch restrictions are normal in some browsers
        }
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAnnotator)
  } else {
    initAnnotator()
  }
})()
