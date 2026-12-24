package dev.rdlc.visual

import java.awt.Color
import java.awt.geom.Point2D
import java.awt.geom.Rectangle2D
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.util.Base64
import javax.imageio.ImageIO
import javax.swing.*
import kotlin.math.ceil
import kotlin.math.sqrt
import kotlin.system.exitProcess

// One process per VS Code editor. Only the extension host supplies XML, never the webview.
private fun json(value: Any?): String = when(value) {
    null -> "null"
    is Number, is Boolean -> value.toString()
    is List<*> -> value.joinToString(",","[","]") { json(it) }
    is Map<*,*> -> value.entries.joinToString(",","{","}") { json(it.key)+":"+json(it.value) }
    else -> buildString {
        append('"')
        for (c in value.toString()) when(c) {
            '"','\\' -> append('\\').append(c)
            in '\u0000'..'\u001f' -> append("\\u").append(c.code.toString(16).padStart(4,'0'))
            else -> append(c)
        }
        append('"')
    }
}

private fun rect(b: Rectangle2D) = mapOf("x" to b.x,"y" to b.y,"w" to b.width,"h" to b.height)
private fun Color.hex() = "#%06x".format(rgb and 0xffffff)
private fun textInfo(t: RdlcText?) = if (t == null) emptyMap() else with(t.style) {
    mapOf("editable" to t.editable,"value" to t.value,"font" to fontFamily,"pt" to fontSize?.times(.75),
        "bold" to bold,"italic" to italic,"underline" to underline,"align" to textAlign,
        "ink" to color.hex(),"fill" to background?.hex(),"format" to t.rawFormat(),"vertical" to verticalAlign)
}

private class Session {
    private val designer = RdlcDesigner()
    private val model = designer.model
    private val canvas = designer.canvas
    private val page = RdlcCanvas(model)
    private var changed = false
    private var note = ""
    private var xml = ""
    init {
        canvas.onModelChanged = { changed = true }
        canvas.onMessage = { note = it }
    }
    private fun picture(): String {
        val w = model.reportWidth
        val h = model.designHeight
        require(w in 1.0..24000.0 && h in 1.0..48000.0) { "Page size outside the visual editor range. Check the report dimensions in XML." }
        val scale = minOf(1.6, sqrt(6_000_000/(w*h)), 10000/maxOf(w,h))
        require(scale >= .2) { "Page too large for design preview." }
        val image = BufferedImage(ceil(w*scale).toInt(),ceil(h*scale).toInt(),BufferedImage.TYPE_INT_RGB)
        page.zoom = scale
        val g = image.createGraphics()
        try {
            g.color = Color.WHITE
            g.fillRect(0,0,image.width,image.height)
            g.translate(-RdlcCanvas.PAGE_X,-RdlcCanvas.PAGE_Y)
            RdlcPainter(page).paint(g,null)
        } finally { g.dispose() }
        val output = ByteArrayOutputStream()
        ImageIO.write(image,"png",output)
        return Base64.getEncoder().encodeToString(output.toByteArray())
    }
    private fun snapshot(): Map<String,Any?> {
        if (!model.valid) return mapOf("empty" to xml.isBlank(),"error" to model.error)
        return mapOf("width" to model.reportWidth,"height" to model.designHeight,"picture" to picture(),
            "section" to model.sectionIndex,"sections" to model.sectionCount,
            "bands" to RdlcSection.entries.map { model.end(it)-model.start(it) },
            "datasets" to model.datasets,"legacy" to model.legacy,
            "data" to model.data.mapValues { (_,fields) -> fields.map { it.label } },
            "items" to model.items.map { i ->
                val b = i.absoluteBounds()
                val table = i.table
                rect(b) + textInfo(i.text) + mapOf("id" to i.id,"type" to i.type,"left" to i.bounds.x,
                    "top" to i.bounds.y-i.sectionOffset,"section" to i.section.title,
                    "source" to i.value,"hidden" to i.element.child("Visibility")?.text("Hidden"),
                    "tip" to i.element.text("ToolTip"),"dataset" to table?.dataset,
                    "rowGroups" to table?.groups(false),"colGroups" to table?.groups(true),
                    "cells" to table?.layout(b)?.map { (c,r) ->
                        rect(r) + textInfo(c.text) + mapOf("row" to c.row,"col" to c.column,
                            "rowHeight" to table.heights[c.row],"colWidth" to table.widths[c.column])
                    })
            })
    }
    private fun dimension(v: String, min: Double = 0.0) =
        requireNotNull(RdlcModel.parseMeasure(v)?.takeIf { it in min..24000.0 }) { "Enter a valid size in px, pt, cm, mm or in." }
    private fun property(key: String,v: String) {
        val item = canvas.selected
        if (item == null) {
            when (key) {
                "paperWidth" -> model.resizeWidth(dimension(v,8.0))
                "header","body","footer" -> model.resizeBand(RdlcSection.entries[listOf("header","body","footer").indexOf(key)],dimension(v,8.0))
                else -> error("Select an item first.")
            }
            return
        }
        val b = item.bounds
        val t = canvas.textTarget
        val c = canvas.cell
        when (key) {
            "id" -> require(model.rename(item,v.trim())) { "Choose a unique report name starting with a letter." }
            "left" -> b.x = dimension(v)
            "top" -> b.y = dimension(v)+item.sectionOffset
            "w" -> b.width = dimension(v,1.0)
            "h" -> b.height = dimension(v,if (item.type=="Line") 0.0 else 1.0)
            "colWidth" -> b.width = item.table!!.setSize(true,c!!.column,dimension(v,1.0))
            "rowHeight" -> b.height = item.table!!.setSize(false,c!!.row,dimension(v,1.0))
            "dataset" -> { require(v in model.datasets); item.table!!.dataset = v }
            "hidden" -> item.element.ensure("Visibility").put("Hidden",v)
            "tip" -> item.element.put("ToolTip",v)
            "value" -> if (t != null) { require(t.editable); t.value = v } else {
                require(item.type=="Subreport" || item.type=="Image"); item.value = v
            }
            "Border" -> t!!.border(v)
            "FontSize" -> { require(v.toDouble() in 1.0..200.0); t!!.format(key,v+"pt") }
            "BackgroundColor","Color","FontFamily","FontWeight","FontStyle","TextDecoration","TextAlign","VerticalAlign","Format" -> t!!.format(key,v)
            else -> error("Unknown property")
        }
        if (item.parent == null) {
            if (b.maxX > model.reportWidth) model.resizeWidth(b.maxX)
            if (b.maxY > model.end(item.section)) model.resizeBand(item.section,b.maxY-item.sectionOffset)
        }
        model.constrain(item)
    }
    private fun execute(op: String,args: List<String>) {
        val item = canvas.selected
        when(op) {
            "insert" -> canvas.place(args[0],dimension(args[1]),dimension(args[2]),
                args.getOrNull(3)?.takeIf { it.isNotEmpty() }?.let { dimension(it,1.0) },
                args.getOrNull(4)?.takeIf { it.isNotEmpty() }?.let { dimension(it,1.0) })
            "move" -> canvas.moveSelection(args[0].toDouble(),args[1].toDouble())
            "resize" -> { property("w",args[0]); property("h",args[1]); changed = true }
            "set" -> { property(args[0],args[1]); changed = true }
            "assign" -> {
                val field = model.data.getValue(args[0])[args[1].toInt()]
                val point = if (args.size<4) null else Point2D.Double(dimension(args[2]),dimension(args[3]))
                if (!canvas.bindField(field,point)) error(note.ifBlank { "Select an editable textbox or cell." })
            }
            "delete" -> canvas.deleteSelection()
            "duplicate" -> if (canvas.copyItems()) canvas.pasteItems()
            "align" -> canvas.align(args.first())
            "table" -> {
                val col = args[0]=="column"
                val del = args[1]=="delete"
                val cell = checkNotNull(canvas.cell)
                require(item!!.table!!.canChange(col,if(col) cell.column else cell.row,del)) { "This member is grouped or merged. Edit its structure in Groups or Definition." }
                canvas.changeTable(col,del)
            }
            "preview" -> designer.preview()
            "database" -> designer.queryDialog()
            "dataset" -> designer.dataDialog(false)
            "parameter" -> designer.dataDialog(true)
            "visual" -> { require(item?.type in listOf("Map","GaugePanel")); designer.visualDialog() }
            "groups" -> designer.groupDialog()
            "definition" -> designer.definition()
            "expression" -> canvas.expression()
            "drill" -> canvas.drillDialog()
            "properties" -> {
                val editor = RdlcProperties(canvas)
                editor.refresh()
                editor.preferredSize = java.awt.Dimension(405,540)
                JOptionPane.showMessageDialog(designer,editor,"Properties",JOptionPane.PLAIN_MESSAGE)
                canvas.beforeAction()
                canvas.beforeAction = {}
            }
            else -> error("Unsupported designer command")
        }
    }
    fun handle(args: List<String>): Map<String,Any?> {
        note = ""
        changed = false
        val op = args.first()
        if (op=="load" || op=="section" || op=="blank") {
            if (op=="load") xml = args[1]
            if (op=="blank") { require(xml.isBlank()); xml = EMPTY_REPORT }
            designer.load(xml,if (op=="section") args[1].toInt() else model.sectionIndex)
            return mapOf("view" to snapshot(),"xml" to if (op=="blank") xml else null)
        }
        check(model.valid)
        val items = args[1].split(',').filter { it.isNotEmpty() }.map { model.items[it.toInt()] }
        val main = items.lastOrNull()
        val cell = if (args[2].isBlank()) null else main!!.cells[args[2].toInt()][args[3].toInt()]
        canvas.select(main,cell)
        if (items.size>1) { canvas.selectedItems.clear(); canvas.selectedItems.addAll(items) }
        execute(op,args.drop(4))
        if (!changed) return mapOf("note" to note)
        val target = canvas.selected?.id
        val updated = checkNotNull(model.toXml())
        designer.load(updated)
        check(model.valid) { model.error.orEmpty() }
        val view = snapshot()
        xml = updated
        return mapOf("xml" to updated,"view" to view,"target" to target,"note" to note)
    }
    fun restore() { designer.load(xml) }
}

fun main() {
    val output = System.out
    System.setOut(System.err)
    var session: Session? = null
    SwingUtilities.invokeAndWait {
        UIManager.setLookAndFeel(UIManager.getSystemLookAndFeelClassName())
        session = Session()
    }
    System.`in`.bufferedReader(Charsets.UTF_8).forEachLine { line ->
        SwingUtilities.invokeAndWait {
            try {
                val request = line.split('\t').map { Base64.getDecoder().decode(it).decodeToString() }
                output.println(json(session!!.handle(request)))
            } catch (e: Exception) {
                runCatching { session!!.restore() }
                output.println(json(mapOf("error" to (e.message ?: "Cannot apply this change."))))
            }
        }
    }
    exitProcess(0)
}
