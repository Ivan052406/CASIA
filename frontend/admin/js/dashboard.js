
/* =====================================================
   CASIA MAIN DASHBOARD JAVASCRIPT
   Connects dashboard to the CASIA API
   ===================================================== */

const API_URL = "/api/dashboard";



// INITIALIZE DASHBOARD

// INITIALIZE DASHBOARD
document.addEventListener("DOMContentLoaded", async () => {

    document.addEventListener("casia:navigation-ready", adjustDashboardSpacing, { once: true });

    displayCurrentDate();

    const rangeSelect = document.getElementById("rangeSelect");
    if (rangeSelect) {
        rangeSelect.addEventListener("change", loadDashboard);
    }

    loadDashboard();
});


// ADJUST DASHBOARD CONTENT TO NAVIGATION WIDTH
function adjustDashboardSpacing() {
    const sidebar = document.querySelector("#nav-placeholder .navbar");

    if (!sidebar) {
        console.error("Shared navigation sidebar not found.");
        return;
    }

    const updateWidth = () => {
        const width = sidebar.getBoundingClientRect().width;

        document.documentElement.style.setProperty(
            "--navigation-width",
            `${width}px`
        );
    };

    updateWidth();

    if (window.dashboardNavObserver) {
        window.dashboardNavObserver.disconnect();
    }

    window.dashboardNavObserver = new ResizeObserver(updateWidth);
    window.dashboardNavObserver.observe(sidebar);

    window.addEventListener("resize", updateWidth);
}


// DISPLAY CURRENT DATE
function displayCurrentDate() {
    const dateElement = document.getElementById("dashboardDate");

    if (!dateElement) return;

    dateElement.textContent = new Date().toLocaleDateString(
        "en-PH",
        {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric"
        }
    );
}


// LOAD DASHBOARD DATA
async function loadDashboard() {
    hideMessage();

    try {
        const response = await fetch(`${API_URL}?days=${getSelectedDays()}`, {
            method: "GET",
            credentials: "same-origin",
            headers: {
                "Accept": "application/json"
            }
        });

        const result = await response.json();

        if (response.status === 401) {
            window.location.href = "/student/pages/login.html";
            return;
        }

        if (response.status === 403) {
            throw new Error(
                result.message || "You do not have permission to access this dashboard."
            );
        }

        if (!response.ok) {
            throw new Error(
                result.message || "Unable to retrieve dashboard data."
            );
        }

        // Accept both wrapped and flat API responses
        const data = result.data;

        if (!data || typeof data !== "object") {
            throw new Error("Invalid dashboard response.");
        }

        updateDashboard(data);

    } catch (error) {
        console.error("Dashboard loading error:", error);

        showMessage(
            error.message || "Unable to connect to the dashboard server.",
            "error"
        );

    }
}


// UPDATE ALL DASHBOARD SECTIONS
function updateDashboard(data) {
    window.currentBusinessName = data.businessName || "";
    setText("businessName", (data.businessName || "CASIA MANAGEMENT").toUpperCase());
    updateRangeLabels();
    updateStatistics(data);
    updateSummary(data);

    updateTransactions(
        Array.isArray(data.recentTransactions)
            ? data.recentTransactions
            : []
    );

    updateRestocking(
        Array.isArray(data.recentRestocking)
            ? data.recentRestocking
            : []
    );
    updateBranchPerformance(
        Array.isArray(data.branchPerformance) ? data.branchPerformance : []
    );

    updateSalesChart(Array.isArray(data.salesByDay) ? data.salesByDay : []);

    updateLowStockList(
        Array.isArray(data.lowStockItems) ? data.lowStockItems : []
    );

    updateTopSellingList(
        Array.isArray(data.topSellingProducts) ? data.topSellingProducts : []
    );
}


// UPDATE KPI CARDS
function updateStatistics(data) {
    setText("todaySales", formatCurrency(data.todaySales));
    setText("totalTransactions", formatNumber(data.totalTransactions));
}


// UPDATE SECONDARY SUMMARY
function updateSummary(data) {
    setText("totalItemsSold", formatNumber(data.totalItemsSold));

    const peakPeriod = data.peakCustomerPeriod;
    setText("peakPeriod", peakPeriod?.period || "No data");
    setText("peakTransactions", peakPeriod ? formatNumber(peakPeriod.transactions) : "0");

}


// SELECTED DATE RANGE (1, 7, 14 or 30 days)
function getSelectedDays() {
    const select = document.getElementById("rangeSelect");
    return Number(select?.value) || 7;
}


// UPDATE TEXT THAT DEPENDS ON THE SELECTED RANGE
function updateRangeLabels() {
    const days = getSelectedDays();
    const select = document.getElementById("rangeSelect");
    const rangeName = select?.options[select.selectedIndex]?.text || "Last 7 Days";
    const label = days === 1 ? "Today" : rangeName;
    const period = days === 1 ? "today" : `the last ${days} days`;

    setText("salesRangeText", `Sales for ${period} across all branches`);
    setText("topRangeText", days === 1 ? "Most sold today" : `Most sold in ${period}`);

    setText("salesLabel", `Sales · ${label}`);
    setText("transactionsLabel", `Transactions · ${label}`);
    setText("itemsLabel", `Items Sold · ${label}`);
    setText("peakLabel", `Peak Sales Period · ${label}`);
}


// RECENT TRANSACTIONS TABLE
// RECENT TRANSACTIONS TABLE
function updateTransactions(transactions) {
    const table = document.getElementById("transactionsTable");
    if (!table) return;
    if (!transactions.length) {
        table.innerHTML = '<tr><td colspan="6" class="empty-row">No transactions recorded yet.</td></tr>';
        return;
    }
    table.innerHTML = transactions.map(sale => `
        <tr>
            <td>#${escapeHTML(sale.sale_id)}</td>
            <td>${escapeHTML(sale.branch_name || "—")}</td>
            <td>${formatDate(sale.sale_date)}</td>
            <td>${formatTime(sale.sale_time)}</td>
            <td>${escapeHTML(sale.business_name || window.currentBusinessName || "Unknown Business")}</td>
            <td>${formatCurrency(sale.total_amount)}</td>
        </tr>
    `).join("");
}


// RECENT RESTOCKING TABLE
function updateRestocking(restocks) {
    const table = document.getElementById("restockingTable");
    if (!table) return;
    if (!restocks.length) {
        table.innerHTML = '<tr><td colspan="6" class="empty-row">No restocking records available.</td></tr>';
        return;
    }
    table.innerHTML = restocks.map(restock => `
        <tr>
            <td>#${escapeHTML(restock.restock_id)}</td>
            <td>${escapeHTML(restock.branch_name || "—")}</td>
            <td>${escapeHTML(restock.product_name || "Unknown")}</td>
            <td>${formatNumber(restock.quantity)}</td>
            <td>${escapeHTML(restock.supplier_name || "Unknown")}</td>
            <td>${formatDate(restock.restock_date)}</td>
        </tr>
    `).join("");
}

function updateBranchPerformance(branches) {
    const table = document.getElementById("branchPerformanceTable");
    if (!table) return;
    if (!branches.length) {
        table.innerHTML = '<tr><td colspan="6" class="empty-row">No active branches are available.</td></tr>';
        return;
    }
    table.innerHTML = branches.map(branch => `
        <tr>
            <td>${escapeHTML(branch.branch_name)}</td>
            <td>${formatCurrency(branch.today_sales)}</td>
            <td>${formatNumber(branch.transactions_today)}</td>
            <td>${formatNumber(branch.items_sold_today)}</td>
            <td>${formatNumber(branch.stock_units)}</td>
            <td>${formatNumber(branch.low_stock_items)}</td>
        </tr>
    `).join("");
}


// SET ELEMENT TEXT
function setText(id, value) {
    const element = document.getElementById(id);

    if (element) {
        element.textContent = value;
    }
}


// FORMAT CURRENCY
function formatCurrency(value) {
    return new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP"
    }).format(Number(value || 0));
}


// FORMAT NUMBERS
function formatNumber(value) {
    return new Intl.NumberFormat("en-PH").format(
        Number(value || 0)
    );
}


// FORMAT DATE
function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return escapeHTML(value);
    }

    return date.toLocaleDateString("en-PH", {
        year: "numeric",
        month: "short",
        day: "numeric"
    });
}


// FORMAT TIME
function formatTime(value) {
    if (!value) return "—";

    const time = String(value);

    const match = time.match(/^(\d{1,2}):(\d{2})/);

    if (!match) return escapeHTML(time);

    let hours = Number(match[1]);
    const minutes = match[2];

    const period = hours >= 12 ? "PM" : "AM";

    hours = hours % 12 || 12;

    return `${hours}:${minutes} ${period}`;
}


// PREVENT HTML INJECTION IN TABLE VALUES
function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => {
        const entities = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        };

        return entities[character];
    });
}


// DISPLAY STATUS MESSAGE
function showMessage(message, type) {
    const element = document.getElementById("dashboardMessage");

    if (!element) return;

    element.textContent = message;
    element.className = `dashboard-message ${type}`;
}


// HIDE STATUS MESSAGE
function hideMessage() {
    const element = document.getElementById("dashboardMessage");

    if (!element) return;

    element.textContent = "";
    element.className = "dashboard-message hidden";
}


// SALES OVERVIEW CHART
let salesChartInstance = null;

function updateSalesChart(days) {
    const canvas = document.getElementById("salesChart");
    if (!canvas || typeof Chart === "undefined") return;

    const labels = days.map(day => formatShortDay(day.sale_date));
    const values = days.map(day => Number(day.total_sales || 0));

    if (salesChartInstance) {
        salesChartInstance.data.labels = labels;
        salesChartInstance.data.datasets[0].data = values;
        salesChartInstance.update();
        return;
    }

    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, 0, 260);
    gradient.addColorStop(0, "rgba(139, 94, 60, 0.35)");
    gradient.addColorStop(1, "rgba(139, 94, 60, 0.02)");

    salesChartInstance = new Chart(canvas, {
        type: "line",
        data: {
            labels,
            datasets: [{
                label: "Sales",
                data: values,
                borderColor: "#7a4a2a",
                backgroundColor: gradient,
                fill: true,
                tension: 0.4,
                borderWidth: 2.5,
                pointRadius: 4,
                pointBackgroundColor: "#7a4a2a"
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: context => formatCurrency(context.parsed.y)
                    }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { callback: value => "₱" + formatCompact(value) },
                    grid: { color: "#efe6db" }
                },
                x: { grid: { display: false } }
            }
        }
    });
}


// LOW STOCK ALERT LIST
function updateLowStockList(items) {
    const list = document.getElementById("lowStockList");
    if (!list) return;

    if (!items.length) {
        list.innerHTML = '<li class="db-empty">No products are low on stock.</li>';
        return;
    }

    list.innerHTML = items.map(item => `
        <li class="db-list-item">
            <div class="db-list-icon warn"><i class="fa-solid fa-box"></i></div>
            <div class="db-list-body">
                <strong>${escapeHTML(item.product_name)}</strong>
                <span>${escapeHTML(item.branch_name || "—")} · minimum ${formatNumber(item.minimum_stock)}</span>
            </div>
            <span class="db-badge danger">${formatNumber(item.quantity)} pcs</span>
        </li>
    `).join("");
}


// TOP SELLING PRODUCTS LIST
function updateTopSellingList(items) {
    const list = document.getElementById("topSellingList");
    if (!list) return;

    if (!items.length) {
        list.innerHTML = '<li class="db-empty">No sales in the selected period.</li>';
        return;
    }

    const maxSold = Math.max(...items.map(item => Number(item.quantity_sold || 0)), 1);

    list.innerHTML = items.map(item => {
        const percent = Math.round((Number(item.quantity_sold || 0) / maxSold) * 100);

        return `
        <li class="db-list-item db-progress">
            <div class="db-list-body">
                <strong>${escapeHTML(item.product_name)}</strong>
                <div class="db-bar"><span style="width: ${percent}%"></span></div>
            </div>
            <span class="db-count">${formatNumber(item.quantity_sold)}</span>
        </li>
        `;
    }).join("");
}


// SHORT DAY LABEL (e.g. "Mon") FROM A DATE VALUE
function formatShortDay(value) {
    const text = String(value || "").slice(0, 10);
    const date = new Date(`${text}T00:00:00`);

    if (Number.isNaN(date.getTime())) return text;

    return date.toLocaleDateString("en-PH", { weekday: "short" });
}


// COMPACT NUMBER FOR CHART AXIS (e.g. 40k)
function formatCompact(value) {
    return new Intl.NumberFormat("en-PH", { notation: "compact" }).format(Number(value || 0));
}