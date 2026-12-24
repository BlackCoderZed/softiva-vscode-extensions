# Softiva RDLC Designer for Visual Studio Code

Open a local .rdlc file in a trusted workspace. Use **Reopen Editor With → RDLC Designer** if another editor owns the file. **RDLC: New Report** creates a new file. Choose **Create blank report** to start the layout. The **XML** button opens the standard text editor.

Choose a toolbox item and click or drag on the page. Select an item to edit its properties. Drag fields onto a cell or textbox. Double-click text to edit it and press Enter to apply, Shift+Enter for a new line or Escape to cancel. Use Ctrl-click or a marquee to select several items. F2 edits text, Ctrl+D duplicates, Delete clears the selection and the arrow keys move it. Right-click a cell to show its controls. Select the table to edit groups. Use VS Code Save and Undo for committed changes.

The designer tab uses the same report model as Softiva for Rider. Advanced commands open native desktop dialogs. Switch to the dialog to finish the operation, then return to VS Code. Close a dialog before editing XML in another editor. Restart designer closes the running helper and clears unsaved preview data.

- **Preview** opens the local ReportViewer dialog. Supply CSV, TSV, JSON or sample data. Set parameters and click **Run Report**. Navigate pages, print, export or click an underlined drillthrough link. Choose the local detail report and run it with the mapped values.
- **Database query** browses SQLite, SQL Server, PostgreSQL and MariaDB/MySQL and creates a typed dataset from a SELECT. Use a read-only account. Review SQL before execution. Query results and connection passwords are excluded from the report. SQL text is saved for new datasets.
- **Edit groups** controls table and matrix members, filtering, sorting, aggregates and page breaks. **Definition** edits the report tree.
- Double-click maps or gauges to edit embedded geographic layers and single-pointer gauges. Linux preview renders these as images on a temporary copy. Advanced spatial bindings and SSRS sessions are unsupported.

## Requirements

Linux x64 desktop with a graphical session, fontconfig and standard GTK/X11 libraries. A private Java runtime is included. Preview and export require .NET 10, Bubblewrap, util-linux and Poppler tools. The report renderer runs in a separate network-isolated process. Only execute trusted reports and SQL. No Rider installation is needed.

## Building in the source repository

Keep this folder beside `softiva-rdlc-designer-rider` for the shared sources. From this folder run `bash build.sh` with JDK 21 (JAVA_HOME), Gradle 8.11.1, Node.js 22+, @vscode/vsce, Python 3, Git and .NET 10 SDK available. The build uses shared Kotlin sources, the local renderer and checksum-pinned JDBC providers. The host is independent of the IntelliJ APIs. Use code --install-extension with the resulting VSIX.
