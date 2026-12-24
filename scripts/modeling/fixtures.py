"""Create wholly synthetic Haohu source materials. Do not read any user orders."""

from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from docx import Document

path = Path(__file__).resolve().parents[2] / "examples/modeling"
path.mkdir(parents=True, exist_ok=True)
book = Workbook()
book.remove(book.active)
tables = {
    "店铺": [
        ["店铺编号", "店铺名称", "平台"],
        ["S01", "皓湖演练一店", "演练商城"],
        ["S02", "皓湖演练二店", "演练商城"],
    ],
    "订单行": [
        ["订单行号", "店铺编号", "实付金额（分）", "数量"],
        ["D1007-L2", "S01", 100000, 1],
        ["D1008-L1", "S02", 100000, 1],
        ["D1010-L1", "S01", 100000, 1],
    ],
    "售后工单": [
        ["工单编号", "订单行号", "售后类型", "是否退货"],
        ["T01", "D1007-L2", "仅退款", False],
        ["T02", "D1008-L1", "退货退款", True],
        ["T03", "D1010-L1", "仅退款", False],
    ],
    "退款核准单": [
        ["核准单", "工单编号", "拟退分", "可退实付分"],
        ["A01", "T01", 18000, 100000],
        ["A02", "T02", 18000, 100000],
        ["A03", "T03", 18000, 100000],
    ],
    "渠道回执": [
        ["退款号", "核准单", "已退分", "渠道终态"],
        ["R01", "A01", 18000, "成功"],
        ["R02", "A02", 18000, "成功"],
        ["R03", "A03", 17999, "成功"],
    ],
    "经营贡献": [
        ["核算编号", "订单行号", "商品毛利分", "变动费用分", "经营贡献分"],
        ["G01", "D1007-L2", 34000, 9000, 25000],
        ["G02", "D1008-L1", 34000, 9000, 25000],
    ],
}
for name, rows in tables.items():
    sheet = book.create_sheet(name)
    for row in rows:
        sheet.append(row)
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="203961")
        sheet.column_dimensions[cell.column_letter].width = 21
    sheet.freeze_panes = "A2"
book.save(path / "皓湖演练台账.xlsx")
d = Document()
d.add_heading("皓湖电商 · 退款与经营贡献", 0)
d.add_paragraph("合成演练材料。金额单位为分，所有记录仅用于验证。")
d.add_heading("对象和关系", level=1)
d.add_paragraph("售后工单包含工单编号、售后类型、是否退货和处理时限。")
d.add_paragraph("每个售后工单关联一个订单行。")
d.add_paragraph("退款核准单对应售后工单。")
d.add_paragraph("渠道回执关联退款核准单。")
d.add_heading("办理规则", level=1)
d.add_paragraph(
    "退款核准单的拟退分不得超过可退实付分减去历史已退分和在途冻结分后的余额。"
)
d.add_paragraph("如果渠道回执的已退分与核准分不一致，则暂停核销并转入补证。")
d.add_paragraph("售后工单为退货退款时，必须先确认退件实收和品相。")
d.add_heading("经营口径", level=1)
d.add_paragraph("商品毛利 = 实付分 - 退款分 + 补贴分 - 销售成本分。")
d.add_paragraph("经营贡献 = 商品毛利分 - 变动费用分。")
d.add_paragraph("未分摊分必须单列，不得重复扣减。")
d.save(path / "皓湖退款与经营贡献规范.docx")
