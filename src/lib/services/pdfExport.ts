import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

interface PDFExportOptions {
  transactions: Array<{
    date: string;
    category: string;
    type: "income" | "expense";
    amount: number;
    description?: string;
  }>;
  summary: {
    totalIncome: number;
    totalExpense: number;
    netSavings: number;
    savingsRate: number;
  };
  period: string;
  /** Expense per category, largest first */
  categories: Array<{ name: string; amount: number }>;
  currency?: string;
}

export async function generatePDF(options: PDFExportOptions): Promise<void> {
  const {
    transactions,
    summary,
    period,
    categories,
    currency = "IDR",
  } = options;

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  let yPosition = margin;

  // Header
  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.text("CZmoneY", margin, yPosition);

  doc.setFontSize(16);
  doc.text("Financial Report", pageWidth - margin, yPosition, {
    align: "right",
  });

  yPosition += 8;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(100, 100, 100);
  doc.text(`Period: ${period}`, margin, yPosition);

  const today = new Date().toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  doc.text(`Generated: ${today}`, pageWidth - margin, yPosition, {
    align: "right",
  });

  yPosition += 5;
  doc.setDrawColor(200, 200, 200);
  doc.line(margin, yPosition, pageWidth - margin, yPosition);
  yPosition += 10;

  // Summary Section
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(0, 0, 0);
  doc.text("SUMMARY", margin, yPosition);
  yPosition += 7;

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: currency,
      minimumFractionDigits: 0,
    }).format(amount);
  };

  // Without income there is nothing to save from
  const summaryData =
    summary.totalIncome > 0
      ? [
          ["Total Income:", formatCurrency(summary.totalIncome)],
          ["Total Expense:", formatCurrency(summary.totalExpense)],
          ["Net Savings:", formatCurrency(summary.netSavings)],
          ["Savings Rate:", `${summary.savingsRate.toFixed(1)}%`],
        ]
      : [["Total Expense:", formatCurrency(summary.totalExpense)]];

  summaryData.forEach(([label, value]) => {
    doc.text(label, margin + 5, yPosition);
    doc.setFont("helvetica", "bold");
    doc.text(value, margin + 60, yPosition);
    doc.setFont("helvetica", "normal");
    yPosition += 6;
  });

  yPosition += 5;
  doc.line(margin, yPosition, pageWidth - margin, yPosition);
  yPosition += 10;

  // Expense per category: name, a bar against the largest, share and amount
  if (categories.length > 0) {
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("CATEGORY BREAKDOWN", margin, yPosition);
    yPosition += 7;

    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    const barLeft = margin + 60;
    const barWidth = 60;
    for (const { name, amount } of categories) {
      if (yPosition > pageHeight - 20) {
        doc.addPage();
        yPosition = margin;
      }
      const label = doc.splitTextToSize(name, barLeft - margin - 8)[0];
      doc.text(label, margin + 5, yPosition);
      doc.setFillColor(47, 98, 255);
      doc.rect(
        barLeft,
        yPosition - 3,
        Math.max(0.3, (amount / categories[0].amount) * barWidth),
        3.4,
        "F",
      );
      const share = (amount / summary.totalExpense) * 100;
      doc.text(`${share.toFixed(1)}%`, barLeft + barWidth + 17, yPosition, {
        align: "right",
      });
      doc.text(formatCurrency(amount), pageWidth - margin, yPosition, {
        align: "right",
      });
      yPosition += 6;
    }
    yPosition += 5;
  }

  // Check if we need a new page
  if (yPosition > pageHeight - 80) {
    doc.addPage();
    yPosition = margin;
  }

  doc.line(margin, yPosition, pageWidth - margin, yPosition);
  yPosition += 10;

  // Transaction Table
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text("TRANSACTION DETAILS", margin, yPosition);
  yPosition += 7;

  const tableData = transactions.map((t) => [
    new Date(t.date).toLocaleDateString("en-US", {
      day: "numeric",
      month: "short",
    }),
    t.category,
    t.type === "income" ? "Income" : "Expense",
    formatCurrency(t.amount),
    t.description || "-",
  ]);

  autoTable(doc, {
    startY: yPosition,
    head: [["Date", "Category", "Type", "Amount", "Description"]],
    body: tableData,
    theme: "striped",
    headStyles: {
      fillColor: [31, 142, 241],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 10,
    },
    bodyStyles: {
      fontSize: 9,
      textColor: [50, 50, 50],
    },
    alternateRowStyles: {
      fillColor: [245, 245, 245],
    },
    columnStyles: {
      0: { cellWidth: 25 },
      1: { cellWidth: 40 },
      2: { cellWidth: 25 },
      3: { cellWidth: 35, halign: "right" },
      4: { cellWidth: "auto" },
    },
    margin: { left: margin, right: margin },
    didParseCell: (data) => {
      if (data.column.index === 3 && data.section === "body") {
        if (transactions[data.row.index].type === "expense") {
          data.cell.styles.textColor = [220, 38, 38];
        } else {
          data.cell.styles.textColor = [34, 197, 94];
        }
      }
    },
  });

  // Footer
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth / 2, pageHeight - 10, {
      align: "center",
    });
  }

  // Save PDF
  const filename = `CZmoneY_Report_${period.replace(/\s+/g, "_")}.pdf`;
  doc.save(filename);
}
