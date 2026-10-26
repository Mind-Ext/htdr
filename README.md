<h2 align="center">htdr</h2>
<p align="center"> 📜 HyperText: Do Read 🧐</p>
<!-- 📑📃📜📄 -->

`htdr` is a local-first utility for saving, reading, and annotating HTML academic papers.

HTML is becoming an increasingly popular alternative to PDF in academic publishing, widely available from mainstream publishers and preprint servers. HTML papers provide responsive layouts and improved accessibility, but are traditionally hard to save and annotate offline.

`htdr` aims to make HTML viable as a primary format for academic reading by providing a complete offline reading workflow consisting of three components:
-  *Capture*: 1-click saving of papers via a browser userscript *connector*
-  *Store*: automatic local library management via a background *daemon*
-  *Read & Annotate*: a simple in-browser *reader* for saved papers

Papers are saved as local HTML files with deduplicated assets. Annotations are stored alongside in JS(ON) files following the W3C Web Annotation Data Model. Both are text-based, easily accessible by programs and agents, and can be opened in any modern web browser (even without `htdr`).
