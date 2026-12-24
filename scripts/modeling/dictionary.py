"""An optional synthetic workbook containing metadata instead of order rows."""

from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

workbook = Workbook()
workbook.remove(workbook.active)
sheets = {
    "字段字典": [
        ("对象名称", "字段名称", "数据类型"),
        ("退件验收单", "验收单号", "字符串"),
        ("退件验收单", "实收件数", "整数"),
        ("退件验收单", "是否完好", "布尔值"),
        ("订单行", "订单行", "文本"),
    ],
    "关系清单": [
        ("起点对象", "关系名称", "终点对象"),
        ("退件验收单", "验收对应订单行", "订单行"),
    ],
    "业务规则": [
        ("适用对象", "规则名称", "规则正文"),
        ("退件验收单", "退件实收核对", "实收件数必须大于零，且应留存验收单号。"),
        ("退件验收单", "品相不符", "如果退件品相不符，则转入人工裁定。"),
    ],
}
for name, rows in sheets.items():
    sheet = workbook.create_sheet(name)
    for row in rows:
        sheet.append(row)
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="203961")
        sheet.column_dimensions[cell.column_letter].width = (
            58 if cell.value == "规则正文" else 24
        )
    sheet.freeze_panes = "A2"
workbook.save(
    Path(__file__).resolve().parents[2] / "examples/modeling/皓湖字典与规则示例.xlsx"
)
