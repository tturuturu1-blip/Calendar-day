// ==================== КОНФИГУРАЦИЯ И ШИФРОВАНИЕ ====================
const STORAGE_KEY = 'encrypted_calendar_data_v1';
const GROUPS_KEY = 'calendar_groups';
const BIRTHDAYS_KEY = 'encrypted_birthdays_v1'; // Отдельный ключ для ДР
const SECRET_KEY = 'MySuperSecretKey_For_LocalCalendar_2024'; 

const generateId = () => Date.now().toString(36) + Math.random().toString(36).substring(2, 7);

function loadData(key) {
    const encrypted = localStorage.getItem(key);
    if (!encrypted) return null;
    try {
        const bytes = CryptoJS.AES.decrypt(encrypted, SECRET_KEY);
        const decryptedStr = bytes.toString(CryptoJS.enc.Utf8);
        return JSON.parse(decryptedStr);
    } catch (e) {
        console.error('Ошибка дешифровки данных', e);
        return null;
    }
}

function saveData(key, data) {
    const jsonStr = JSON.stringify(data);
    const encrypted = CryptoJS.AES.encrypt(jsonStr, SECRET_KEY).toString();
    localStorage.setItem(key, encrypted);
}

// ==================== СОСТОЯНИЕ ====================
let events = loadData(STORAGE_KEY) || {};
let birthdays = loadData(BIRTHDAYS_KEY) || []; // Массив объектов { id, name, date, desc }

// Загружаем группы как объект {name: color}
let knownGroups = {};
try {
    const parsedGroups = JSON.parse(localStorage.getItem(GROUPS_KEY));
    if (Array.isArray(parsedGroups)) {
        const defaultColors = ['#00b4d8', '#7209b7', '#3a0ca3', '#ef4444', '#f59e0b', '#10b981', '#6366f1', '#ec4899'];
        parsedGroups.forEach((g, i) => { knownGroups[g] = defaultColors[i % defaultColors.length]; });
        localStorage.setItem(GROUPS_KEY, JSON.stringify(knownGroups));
    } else if (parsedGroups) {
        knownGroups = parsedGroups;
    }
} catch (e) { knownGroups = {}; }

let currentDate = new Date();
let selectedDate = new Date();
let pickerDate = new Date();
let editingEventInfo = null;
let editingSeriesId = null;
let pendingDeleteInfo = null; 
let pendingSeriesAction = null; 

let isCalendarExpanded = false; 
let inlineFormTime = null;
let expandedEvents = new Set(); 
let activeClusterIndices = {}; 

const COLORS = ['#00b4d8', '#7209b7', '#3a0ca3', '#ef4444', '#f59e0b', '#10b981', '#6366f1', '#ec4899'];
let selectedColor = COLORS[0];

// ==================== УТИЛИТЫ ДАТ ====================
const pad = n => String(n).padStart(2, '0');
const formatDateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const formatMonthDayKey = (d) => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; // Для сравнения ДР
const MONTHS_RU = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const MONTHS_SHORT = ['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'];
const MONTHS_GENITIVE = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
const WEEKDAYS_FULL = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];

function roundToHalfHour(timeStr) {
    if (!timeStr) return '00:00';
    let [h, m] = timeStr.split(':').map(Number);
    if (m < 30) m = '00';
    else m = '30';
    return `${pad(h)}:${m}`;
}

function addHalfHourToTime(timeStr) {
    if (!timeStr) return '00:30';
    let [h, m] = timeStr.split(':').map(Number);
    m += 30;
    if (m >= 60) { m -= 60; h = (h + 1) % 24; }
    return `${pad(h)}:${pad(m)}`;
}

function generateRecurringEvents(baseEvent, startDate, repeatConfig) {
    const { daysOfWeek, duration, unit } = repeatConfig;
    let generated = [];
    let current = new Date(startDate);
    let endDate = new Date(startDate);
    const safeDuration = Math.max(1, Math.min(53, duration));

    if (unit === 'days') {
        endDate.setDate(endDate.getDate() + safeDuration - 1);
    } else if (unit === 'weeks') {
        endDate.setDate(endDate.getDate() + (safeDuration * 7) - 1);
    } else if (unit === 'months') {
        endDate.setMonth(endDate.getMonth() + safeDuration);
    }

    let iterations = 0;
    const maxIterations = 2000;

    while (current <= endDate && iterations < maxIterations) {
        const uiDay = current.getDay() === 0 ? 6 : current.getDay() - 1;
        if (daysOfWeek.includes(uiDay)) {
            generated.push({ ...baseEvent, dateKey: formatDateKey(current) });
        }
        current.setDate(current.getDate() + 1);
        iterations++;
    }
    return generated;
}

// ==================== DOM ЭЛЕМЕНТЫ ====================
const appContainer = document.querySelector('.app-container');
const monthTitle = document.getElementById('monthTitle');
const daysGrid = document.getElementById('daysGrid');
const weekdaysHeader = document.getElementById('weekdaysHeader');
const viewToggleBtn = document.getElementById('viewToggleBtn');
const selectedDateLarge = document.getElementById('selectedDateLarge');
const selectedMonth = document.getElementById('selectedMonth');
const agendaWeekday = document.getElementById('agendaWeekday');
const eventSummary = document.getElementById('eventSummary');
const scheduleSection = document.getElementById('scheduleSection');
const timelineWrapper = document.getElementById('timelineWrapper');

// Элементы бейджа ДР
const birthdayBadge = document.getElementById('birthdayBadge');
const birthdayNames = document.getElementById('birthdayNames');

const modal = document.getElementById('modal');
const modalTitle = document.getElementById('modalTitle');
const eventForm = document.getElementById('eventForm');

// Элементы формы события
const evTitle = document.getElementById('evTitle');
const evDate = document.getElementById('evDate');
const evTime = document.getElementById('evTime');
const evEndTime = document.getElementById('evEndTime');
const evDesc = document.getElementById('evDesc');
const evGroupInput = document.getElementById('evGroup');
const evRepeatCheckbox = document.getElementById('evRepeatCheckbox');
const evRepeatCount = document.getElementById('evRepeatCount');
const evRepeatUnit = document.getElementById('evRepeatUnit');

// Элементы формы ДР
const bdName = document.getElementById('bdName');
const bdDate = document.getElementById('bdDate');
const bdDesc = document.getElementById('bdDesc');

const deleteModal = document.getElementById('deleteModal');
const seriesActionModal = document.getElementById('seriesActionModal');

const groupArrow = document.getElementById('groupArrow');
const groupDropdownMenu = document.getElementById('groupDropdownMenu');

// ==================== ЛОГИКА ВКЛАДОК ====================
window.switchTab = (tab) => {
    if (tab === 'event') {
        document.getElementById('tabBtnEvent').classList.add('active');
        document.getElementById('tabBtnBirthday').classList.remove('active');
        document.getElementById('tabPaneEvent').classList.add('active');
        document.getElementById('tabPaneBirthday').classList.remove('active');
    } else {
        document.getElementById('tabBtnEvent').classList.remove('active');
        document.getElementById('tabBtnBirthday').classList.add('active');
        document.getElementById('tabPaneEvent').classList.remove('active');
        document.getElementById('tabPaneBirthday').classList.add('active');
    }
};
document.getElementById('tabBtnEvent').addEventListener('click', () => switchTab('event'));
document.getElementById('tabBtnBirthday').addEventListener('click', () => switchTab('birthday'));

// ==================== КАСТОМНЫЙ ДРОПДАУН ГРУПП ====================
function renderGroupDropdown(targetMenu, isInline = false) {
    if (!targetMenu) return;
    
    const groupNames = Object.keys(knownGroups);
    if (groupNames.length === 0) {
        targetMenu.innerHTML = '<div class="dropdown-empty">Нет сохраненных групп</div>';
        return;
    }
    
    targetMenu.innerHTML = groupNames.map(g => {
        const clickAction = isInline ? `selectInlineGroup('${g}')` : `selectGroup('${g}')`;
        const groupColor = knownGroups[g] || COLORS[0];
        return `<div class="dropdown-item" onclick="${clickAction}">
            <div class="dropdown-color-dot" style="background-color: ${groupColor}"></div>
            ${g}
        </div>`;
    }).join('');
}

window.selectGroup = (groupName) => {
    evGroupInput.value = groupName;
    groupDropdownMenu.classList.add('hidden');
    if (knownGroups[groupName]) {
        selectedColor = knownGroups[groupName];
        renderColorPicker();
    }
};

window.selectInlineGroup = (groupName) => {
    const inlineGroupInput = document.getElementById('inlineGroup');
    if (inlineGroupInput) inlineGroupInput.value = groupName;
    const inlineMenu = document.getElementById('inlineGroupDropdownMenu');
    if (inlineMenu) inlineMenu.classList.add('hidden');
};

window.toggleInlineGroupDropdown = (e) => {
    if (e) { e.preventDefault(); e.stopPropagation(); }
    const menu = document.getElementById('inlineGroupDropdownMenu');
    if (menu) {
        if (menu.classList.contains('hidden')) {
            renderGroupDropdown(menu, true);
            menu.classList.remove('hidden');
        } else {
            menu.classList.add('hidden');
        }
    }
};

groupArrow.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (groupDropdownMenu.classList.contains('hidden')) {
        renderGroupDropdown(groupDropdownMenu, false);
        groupDropdownMenu.classList.remove('hidden');
    } else {
        groupDropdownMenu.classList.add('hidden');
    }
});

evGroupInput.addEventListener('click', () => {
    if (groupDropdownMenu.classList.contains('hidden')) {
        renderGroupDropdown(groupDropdownMenu, false);
        groupDropdownMenu.classList.remove('hidden');
    }
});

evGroupInput.addEventListener('input', (e) => {
    const typedGroup = e.target.value.trim();
    if (knownGroups[typedGroup]) {
        selectedColor = knownGroups[typedGroup];
        renderColorPicker();
    }
});

document.addEventListener('click', (e) => {
    if (!evGroupInput.contains(e.target) && !groupArrow.contains(e.target) && !groupDropdownMenu.contains(e.target)) {
        groupDropdownMenu.classList.add('hidden');
    }
    const inlineGroupInput = document.getElementById('inlineGroup');
    const inlineArrow = document.querySelector('.inline-group-arrow');
    const inlineMenu = document.getElementById('inlineGroupDropdownMenu');
    
    if (inlineMenu && !inlineMenu.classList.contains('hidden')) {
        if ((inlineGroupInput && !inlineGroupInput.contains(e.target)) && 
            (inlineArrow && !inlineArrow.contains(e.target)) && 
            (!inlineMenu.contains(e.target))) {
            inlineMenu.classList.add('hidden');
        }
    }
});

// ==================== UI ЛОГИКА ====================
evRepeatCheckbox.addEventListener('change', (e) => {
    const repeatOpts = document.getElementById('repeatOptions');
    if (e.target.checked) repeatOpts.classList.remove('hidden');
    else repeatOpts.classList.add('hidden');
});

function renderColorPicker() {
    const picker = document.getElementById('colorPicker');
    picker.innerHTML = COLORS.map(c => 
        `<div class="color-circle ${c === selectedColor ? 'selected' : ''}" style="background-color: ${c}" onclick="selectColor('${c}')"></div>`
    ).join('');
}

window.selectColor = (color) => {
    selectedColor = color;
    renderColorPicker();
};

// ==================== ОТРИСОВКА КАЛЕНДАРЯ ====================
function generateDayCellHTML(dateObj, todayKey, selectedKey) {
    const key = formatDateKey(dateObj);
    let classes = 'day-cell';
    if (key === todayKey) classes += ' today';
    if (key === selectedKey) classes += ' selected';
    
    const dayEvents = events[key] || [];
    
    // Проверяем, есть ли ДР в этот день (сравниваем MM-DD)
    const mmdd = formatMonthDayKey(dateObj);
    const hasBirthday = birthdays.some(b => {
        const bDate = new Date(b.date + 'T00:00:00');
        return formatMonthDayKey(bDate) === mmdd;
    });

    let dotsHtml = '<div class="dots-container">';
    const numDots = Math.min(dayEvents.length, 3);
    
    for (let j = 0; j < numDots; j++) {
        const c = dayEvents[j].color || COLORS[0];
        dotsHtml += `<div class="dot" style="background-color: ${c}"></div>`;
    }
    
    // Если есть ДР, можно добавить фиолетовую точку (или иконку, но точка проще в сетке)
    if (hasBirthday) {
        dotsHtml += `<div class="dot" style="background-color: #ec4899"></div>`; // Розовая точка для ДР
    }
    
    dotsHtml += '</div>';
    if (dayEvents.length === 0 && !hasBirthday) dotsHtml = '<div class="dots-container"></div>';

    return `
        <div class="${classes}" data-date="${key}">
            <span class="day-number">${dateObj.getDate()}</span>
            ${dotsHtml}
        </div>
    `;
}

function renderMonth() {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();

    if (isCalendarExpanded) {
        monthTitle.textContent = MONTHS_RU[month];
    } else {
        const startOfWeek = new Date(selectedDate);
        const dayOfWeek = startOfWeek.getDay();
        const diff = startOfWeek.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1); 
        startOfWeek.setDate(diff);
        
        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(startOfWeek.getDate() + 6);

        const startDay = startOfWeek.getDate();
        const endDay = endOfWeek.getDate();
        const startMonth = MONTHS_SHORT[startOfWeek.getMonth()];
        const endMonth = MONTHS_SHORT[endOfWeek.getMonth()];

        if (startOfWeek.getMonth() === endOfWeek.getMonth()) {
            monthTitle.textContent = `${startDay} - ${endDay}`;
        } else {
            monthTitle.textContent = `${startDay} ${startMonth} - ${endDay} ${endMonth}`;
        }
    }

    const todayKey = formatDateKey(new Date());
    const selectedKey = formatDateKey(selectedDate);
    let daysHtml = '';

    if (isCalendarExpanded) {
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        let startOffset = firstDay.getDay() === 0 ? 6 : firstDay.getDay() - 1;
        
        const prevMonthLastDay = new Date(year, month, 0).getDate();
        for (let i = startOffset - 1; i >= 0; i--) {
            daysHtml += `<div class="day-cell other-month"><span class="day-number">${prevMonthLastDay - i}</span></div>`;
        }
        
        for (let i = 1; i <= lastDay.getDate(); i++) {
            daysHtml += generateDayCellHTML(new Date(year, month, i), todayKey, selectedKey);
        }
        
        const totalCells = Math.ceil((startOffset + lastDay.getDate()) / 7) * 7;
        const nextDaysNeeded = totalCells - (startOffset + lastDay.getDate());
        for (let i = 1; i <= nextDaysNeeded; i++) {
            daysHtml += `<div class="day-cell other-month"><span class="day-number">${i}</span></div>`;
        }
    } else {
        const startOfWeek = new Date(selectedDate);
        const dayOfWeek = startOfWeek.getDay();
        const diff = startOfWeek.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1); 
        startOfWeek.setDate(diff);

        for (let i = 0; i < 7; i++) {
            const d = new Date(startOfWeek);
            d.setDate(startOfWeek.getDate() + i);
            daysHtml += generateDayCellHTML(d, todayKey, selectedKey);
        }
    }

    daysGrid.innerHTML = daysHtml;
    
    document.querySelectorAll('.day-cell:not(.other-month)').forEach(cell => {
        cell.addEventListener('click', () => {
            const [y, m, d] = cell.dataset.date.split('-');
            selectedDate = new Date(y, m - 1, d);
            currentDate = new Date(selectedDate); 
            inlineFormTime = null;
            appContainer.classList.remove('inline-form-active');
            renderMonth(); 
            renderAgenda();
        });
    });
}

viewToggleBtn.addEventListener('click', () => {
    isCalendarExpanded = !isCalendarExpanded;
    viewToggleBtn.textContent = isCalendarExpanded ? 'Расписание' : 'Календарь';
    renderMonth();
});

// ==================== ОТРИСОВКА РАСПИСАНИЯ ====================
window.toggleEventExpand = (id, event) => {
    if (event) event.stopPropagation();
    if (expandedEvents.has(id)) expandedEvents.delete(id);
    else expandedEvents.add(id);
    renderAgenda(true);
};

window.cycleCluster = (clusterId, direction) => {
    const currentIndex = activeClusterIndices[clusterId] || 0;
    activeClusterIndices[clusterId] = currentIndex + direction;
    renderAgenda(true);
};

function renderAgenda(keepScroll = false) {
    const prevScrollTop = scheduleSection.scrollTop;
    const key = formatDateKey(selectedDate);
    const todayKey = formatDateKey(new Date());
    
    selectedDateLarge.textContent = selectedDate.getDate();
    selectedMonth.textContent = MONTHS_GENITIVE[selectedDate.getMonth()];
    agendaWeekday.textContent = WEEKDAYS_FULL[selectedDate.getDay()];

    // ==================== ЛОГИКА ОТОБРАЖЕНИЯ ДНЕЙ РОЖДЕНИЯ ====================
    const mmdd = formatMonthDayKey(selectedDate);
    const todayBirthdays = birthdays.filter(b => {
        const bDate = new Date(b.date + 'T00:00:00');
        return formatMonthDayKey(bDate) === mmdd;
    });

    if (todayBirthdays.length > 0) {
        const names = todayBirthdays.map(b => b.name).join(' • ');
        birthdayNames.textContent = names;
        birthdayBadge.classList.remove('hidden');
        // Сохраняем ID первого ДР, чтобы при клике можно было открыть его на редактирование
        birthdayBadge.dataset.birthdayId = todayBirthdays[0].id; 
    } else {
        birthdayBadge.classList.add('hidden');
        birthdayBadge.dataset.birthdayId = '';
    }

    // ==================== ОТРИСОВКА СОБЫТИЙ ====================
    const dayEvents = events[key] || [];
    const count = dayEvents.length;
    let eventWord = 'событий';
    if (count % 10 === 1 && count % 100 !== 11) eventWord = 'событие';
    else if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) eventWord = 'события';
    eventSummary.textContent = `${count} ${eventWord}`;

    // ... (дальнейший код парсинга и отрисовки событий остается без изменений) ...
    const parsedEvents = dayEvents.map(ev => {
        const [sh, sm] = ev.time.split(':').map(Number);
        const startMins = sh * 60 + sm;
        const endTimeStr = ev.endTime || addHalfHourToTime(ev.time);
        const [eh, em] = endTimeStr.split(':').map(Number);
        let endMins = eh * 60 + em;
        if (endMins <= startMins) endMins += 24 * 60;

        const startRow = Math.floor(startMins / 30) + 1;
        const endRow = Math.ceil(endMins / 30) + 1;
        const rowSpan = Math.max(1, endRow - startRow);
        return { ...ev, endTimeStr, startMins, endMins, startRow, rowSpan };
    });

    parsedEvents.sort((a, b) => a.startMins - b.startMins);

    let clusters = [];
    let currentCluster = [];
    
    parsedEvents.forEach(ev => {
        if (currentCluster.length === 0) {
            currentCluster.push(ev);
        } else {
            const overlaps = currentCluster.some(cEv => cEv.startMins < ev.endMins && cEv.endMins > ev.startMins);
            if (overlaps) {
                currentCluster.push(ev);
            } else {
                clusters.push(currentCluster);
                currentCluster = [ev];
            }
        }
    });
    if (currentCluster.length > 0) clusters.push(currentCluster);

    clusters.forEach((cluster, cIdx) => {
        const clusterId = `cluster_${cIdx}`;
        cluster.forEach((ev, eIdx) => {
            ev.clusterId = clusterId;
            ev.clusterSize = cluster.length;
            ev.clusterIndex = eIdx;
            
            if (activeClusterIndices[clusterId] >= cluster.length) activeClusterIndices[clusterId] = 0;
            if (activeClusterIndices[clusterId] < 0) activeClusterIndices[clusterId] = cluster.length - 1;
        });
    });

    let gridHtml = `<div class="vertical-line"></div>`;
    for (let i = 0; i < 48; i++) {
        const timeStr = `${pad(Math.floor(i/2))}:${i % 2 === 0 ? '00' : '30'}`;
        const slotStartMin = i * 30;
        const slotEndMin = slotStartMin + 30;
        const isOccupied = parsedEvents.some(ev => (ev.startMins < slotEndMin && ev.endMins > slotStartMin));
        const isFormOpen = (inlineFormTime === timeStr);

        gridHtml += `
            <div class="time-label" style="grid-row: ${i + 1};">
                ${timeStr}
                <div class="time-dot"></div>
                ${isOccupied && !isFormOpen ? `
                    <button class="small-add-btn" onclick="openSmallAddModal('${timeStr}')" title="Добавить событие">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                    </button>
                ` : ''}
            </div>
            <div class="time-slot-bg" style="grid-row: ${i + 1};">
                ${!isOccupied && !isFormOpen ? `
                    <button class="add-slot-btn" onclick="openInlineForm('${timeStr}')">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                        Добавить событие
                    </button>
                ` : ''}
                ${isFormOpen ? `
                    <div class="inline-form">
                        <input type="text" id="inlineTitle" placeholder="Название события" autocomplete="off">
                        
                        <div class="input-group" style="position: relative; margin-bottom: 0;">
                            <input type="text" id="inlineGroup" placeholder="Группа..." autocomplete="off" style="padding-right: 32px;">
                            <div class="custom-dropdown-arrow inline-group-arrow" onclick="toggleInlineGroupDropdown(event)">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                            </div>
                            <div class="custom-dropdown-menu hidden" id="inlineGroupDropdownMenu"></div>
                        </div>
                        
                        <textarea id="inlineDesc" placeholder="Описание (необязательно)"></textarea>
                        <div class="inline-actions">
                            <button class="btn-cancel" onclick="closeInlineForm()">Отмена</button>
                            <button class="btn-save" onclick="saveInlineEvent('${key}', '${timeStr}')">Сохранить</button>
                        </div>
                    </div>
                ` : ''}
            </div>
        `;
    }

    let eventsHtml = '';
    parsedEvents.forEach(ev => {
        const isExpanded = expandedEvents.has(ev.id);
        const hasDesc = ev.desc && ev.desc.trim().length > 0;
        
        const activeIdx = activeClusterIndices[ev.clusterId] || 0;
        const isActive = ev.clusterIndex === activeIdx;
        const isStacked = ev.clusterSize > 1;
        
        const zIndex = isExpanded ? 60 : (isActive ? 50 : 10);
        const stackClass = (isStacked && !isActive) ? 'inactive-stack' : '';

        const color = ev.color || COLORS[0];

        const navHtml = isStacked ? `
            <div class="cluster-nav">
                <button class="nav-arrow" onclick="event.stopPropagation(); cycleCluster('${ev.clusterId}', -1)">‹</button>
                <span class="cluster-indicator">${activeIdx + 1}/${ev.clusterSize}</span>
                <button class="nav-arrow" onclick="event.stopPropagation(); cycleCluster('${ev.clusterId}', 1)">›</button>
            </div>
        ` : '';

        const toggleBtnHtml = hasDesc ? `
            <button class="toggle-desc-btn" onclick="toggleEventExpand('${ev.id}', event)" title="Показать/скрыть описание">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </button>
        ` : '';

        eventsHtml += `
            <div class="event-card ${isExpanded ? 'expanded' : ''} ${stackClass}" 
                 style="grid-row: ${ev.startRow} / span ${ev.rowSpan}; border-left-color: ${color}; z-index: ${zIndex};">
                <div class="event-card-header">
                    <div class="event-title-row">
                        <div class="event-title">${ev.title}</div>
                        <div class="event-actions" onclick="event.stopPropagation()">
                            <button class="action-btn edit" onclick="editEvent('${key}', '${ev.id}')">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                            </button>
                            <button class="action-btn delete" onclick="openDeleteModal('${key}', '${ev.id}')">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                            </button>
                        </div>
                    </div>
                    
                    ${ev.group ? `<div class="event-group-badge" style="background-color: ${color}20; color: ${color}; border: 1px solid ${color}60;">${ev.group}</div>` : ''}
                    
                    <div class="event-meta">
                        <div class="event-time-range">${ev.time} - ${ev.endTimeStr}</div>
                        <div class="event-meta-right">
                            ${navHtml}
                            ${toggleBtnHtml}
                        </div>
                    </div>
                </div>
                <div class="event-card-body">
                    <div class="event-desc">${ev.desc || 'Нет описания'}</div>
                </div>
            </div>
        `;
    });

    timelineWrapper.innerHTML = `
        <div class="timeline-container">
            ${gridHtml}
            ${eventsHtml}
        </div>
    `;

    if (keepScroll) {
        scheduleSection.scrollTop = prevScrollTop;
    } else {
        setTimeout(() => {
            const stickyHeader = document.querySelector('.agenda-header');
            const headerHeight = stickyHeader ? stickyHeader.offsetHeight : 0;
            if (inlineFormTime) {
                const [h, m] = inlineFormTime.split(':').map(Number);
                const targetTop = ((h * 60 + m) / 30) * 80;
                scheduleSection.scrollTop = targetTop - headerHeight - 20;
            } else if (key === todayKey) {
                const now = new Date();
                const currentMinutes = now.getHours() * 60 + now.getMinutes();
                const targetTop = (currentMinutes / 30) * 80;
                scheduleSection.scrollTop = targetTop - headerHeight - 20;
            } else if (parsedEvents.length > 0) {
                const firstEv = parsedEvents[0];
                const targetTop = ((firstEv.startMins) / 30) * 80;
                scheduleSection.scrollTop = targetTop - headerHeight - 20;
            } else {
                scheduleSection.scrollTop = (8 * 60 / 30) * 80 - headerHeight - 20;
            }
        }, 50);
    }
}

// ==================== УПРАВЛЕНИЕ ДНЯМИ РОЖДЕНИЯ ====================
// При клике на бейдж открываем модалку с заполненными данными ДР
window.editBirthdayFromBadge = () => {
    const id = birthdayBadge.dataset.birthdayId;
    if (!id) return;
    
    const bd = birthdays.find(b => b.id === id);
    if (!bd) return;

    // Открываем форму
    modalTitle.textContent = 'Редактировать День Рождения';
    switchTab('birthday');
    
    // Заполняем поля
    bdName.value = bd.name;
    bdDate.value = bd.date;
    bdDesc.value = bd.desc || '';
    
    // Меняем поведение формы (через глобальный флаг)
    editingEventInfo = { isBirthday: true, id: bd.id };
    editingSeriesId = null;
    
    modal.classList.add('active');
};

// ==================== МОДАЛЬНЫЕ ОКНА ====================
function openEditModal(dateKey, ev, isSeries = false) {
    groupDropdownMenu.classList.add('hidden');

    editingEventInfo = { dateKey, id: ev.id, isSeries };
    editingSeriesId = isSeries ? ev.seriesId : null;
    
    evTitle.value = ev.title;
    evDate.value = dateKey;
    evTime.value = ev.time;
    evEndTime.value = ev.endTime || addHalfHourToTime(ev.time);
    evDesc.value = ev.desc || '';
    evGroupInput.value = ev.group || '';
    
    selectedColor = ev.color || COLORS[0];
    renderColorPicker();
    
    if (ev.repeatConfig) {
        evRepeatCheckbox.checked = true;
        document.getElementById('repeatOptions').classList.remove('hidden');
        document.querySelectorAll('#repeatWeekdays input').forEach(cb => {
            cb.checked = ev.repeatConfig.daysOfWeek.includes(parseInt(cb.value));
        });
        evRepeatCount.value = ev.repeatConfig.duration;
        evRepeatUnit.value = ev.repeatConfig.unit;
    } else {
        evRepeatCheckbox.checked = false;
        document.getElementById('repeatOptions').classList.add('hidden');
        document.querySelectorAll('#repeatWeekdays input').forEach(cb => cb.checked = false);
        evRepeatCount.value = 1;
        evRepeatUnit.value = 'weeks';
    }
    
    modalTitle.textContent = isSeries ? 'Редактировать серию' : 'Редактировать событие';
    switchTab('event');
    modal.classList.add('active');
}

window.editEvent = (dateKey, id) => {
    const ev = events[dateKey].find(e => e.id === id);
    if (!ev) return;
    
    if (ev.seriesId) {
        pendingSeriesAction = { action: 'edit', dateKey, id, seriesId: ev.seriesId };
        seriesActionModal.classList.add('active');
    } else {
        openEditModal(dateKey, ev);
    }
};

document.getElementById('seriesActionSingle').addEventListener('click', () => {
    if (!pendingSeriesAction) return;
    seriesActionModal.classList.remove('active');
    
    if (pendingSeriesAction.action === 'edit') {
        const ev = events[pendingSeriesAction.dateKey].find(e => e.id === pendingSeriesAction.id);
        openEditModal(pendingSeriesAction.dateKey, { ...ev, seriesId: null, repeatConfig: null }); 
    } else if (pendingSeriesAction.action === 'delete') {
        const { dateKey, id } = pendingSeriesAction;
        events[dateKey] = events[dateKey].filter(ev => ev.id !== id);
        if (events[dateKey].length === 0) delete events[dateKey];
        saveData(STORAGE_KEY, events);
        renderMonth();
        renderAgenda(true);
    }
    pendingSeriesAction = null;
});

document.getElementById('seriesActionAll').addEventListener('click', () => {
    if (!pendingSeriesAction) return;
    seriesActionModal.classList.remove('active');
    
    if (pendingSeriesAction.action === 'edit') {
        const ev = events[pendingSeriesAction.dateKey].find(e => e.id === pendingSeriesAction.id);
        openEditModal(pendingSeriesAction.dateKey, ev, true);
    } else if (pendingSeriesAction.action === 'delete') {
        const { seriesId } = pendingSeriesAction;
        for (let k in events) {
            events[k] = events[k].filter(ev => ev.seriesId !== seriesId);
            if (events[k].length === 0) delete events[k];
        }
        saveData(STORAGE_KEY, events);
        renderMonth();
        renderAgenda(true);
    }
    pendingSeriesAction = null;
});

document.getElementById('seriesActionCancel').addEventListener('click', () => {
    pendingSeriesAction = null;
    seriesActionModal.classList.remove('active');
});

window.openDeleteModal = (dateKey, id) => {
    const ev = events[dateKey].find(e => e.id === id);
    if (!ev) return;
    
    if (ev.seriesId) {
        pendingSeriesAction = { action: 'delete', dateKey, id, seriesId: ev.seriesId };
        seriesActionModal.classList.add('active');
    } else {
        pendingDeleteInfo = { dateKey, id, isBirthday: false };
        deleteModal.classList.add('active');
    }
};

window.closeDeleteModal = () => {
    pendingDeleteInfo = null;
    deleteModal.classList.remove('active');
};

window.confirmDelete = () => {
    if (!pendingDeleteInfo) return;
    
    if (pendingDeleteInfo.isBirthday) {
        birthdays = birthdays.filter(b => b.id !== pendingDeleteInfo.id);
        saveData(BIRTHDAYS_KEY, birthdays);
    } else {
        const { dateKey, id } = pendingDeleteInfo;
        events[dateKey] = events[dateKey].filter(ev => ev.id !== id);
        if (events[dateKey].length === 0) delete events[dateKey];
        saveData(STORAGE_KEY, events);
    }
    
    closeDeleteModal();
    renderMonth();
    renderAgenda(true);
};

// ==================== ОБРАБОТКА ФОРМ ====================
document.getElementById('addBtn').addEventListener('click', () => {
    groupDropdownMenu.classList.add('hidden');

    editingEventInfo = null;
    editingSeriesId = null;
    modalTitle.textContent = 'Новое событие';
    
    // Очистка события
    evTitle.value = '';
    evDesc.value = '';
    evGroupInput.value = '';
    evDate.value = formatDateKey(selectedDate);
    evTime.value = '09:00';
    evEndTime.value = '09:30';
    selectedColor = COLORS[0];
    renderColorPicker();
    evRepeatCheckbox.checked = false;
    document.getElementById('repeatOptions').classList.add('hidden');
    document.querySelectorAll('#repeatWeekdays input').forEach(cb => cb.checked = false);
    evRepeatCount.value = 1;
    evRepeatUnit.value = 'weeks';
    
    // Очистка ДР
    bdName.value = '';
    bdDate.value = formatDateKey(selectedDate);
    bdDesc.value = '';
    
    switchTab('event');
    modal.classList.add('active');
    setTimeout(() => evTitle.focus(), 300);
});

function closeModal() { modal.classList.remove('active'); }
document.getElementById('closeModalBtn').addEventListener('click', closeModal);
modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

eventForm.addEventListener('submit', (e) => {
    e.preventDefault();
    
    const isBirthdayTab = document.getElementById('tabBtnBirthday').classList.contains('active');

    if (isBirthdayTab) {
        // СОХРАНЕНИЕ ДНЯ РОЖДЕНИЯ
        const name = bdName.value.trim();
        const date = bdDate.value;
        const desc = bdDesc.value.trim();

        if (!name || !date) {
            alert('Пожалуйста, заполните имя и дату рождения.');
            return;
        }

        if (editingEventInfo && editingEventInfo.isBirthday) {
            // Редактирование
            const index = birthdays.findIndex(b => b.id === editingEventInfo.id);
            if (index !== -1) {
                birthdays[index] = { id: editingEventInfo.id, name, date, desc };
            }
        } else {
            // Создание
            birthdays.push({ id: generateId(), name, date, desc });
        }

        saveData(BIRTHDAYS_KEY, birthdays);
        closeModal();
        
        // Обновляем дату на выбранную в ДР
        selectedDate = new Date(date + 'T00:00:00');
        currentDate = new Date(selectedDate);
        
        renderMonth();
        renderAgenda();

    } else {
        // СОХРАНЕНИЕ СОБЫТИЯ
        const newDateKey = evDate.value;
        if (!newDateKey) return;
        
        const title = evTitle.value.trim();
        if (!title) {
            alert('Пожалуйста, введите название события.');
            return;
        }

        const time = evTime.value;
        const endTime = evEndTime.value;
        const desc = evDesc.value.trim();
        const group = evGroupInput.value.trim();
        const color = selectedColor;
        const isRepeatEnabled = evRepeatCheckbox.checked;
        
        if (group) {
            knownGroups[group] = color;
            localStorage.setItem(GROUPS_KEY, JSON.stringify(knownGroups));
            renderGroupDropdown(groupDropdownMenu, false);
        }
        
        const baseEventData = { time, endTime, title, desc, group, color };
        
        if (editingSeriesId) {
            for (let k in events) {
                events[k] = events[k].filter(ev => ev.seriesId !== editingSeriesId);
                if (events[k].length === 0) delete events[k];
            }
            editingSeriesId = null;
        } else if (editingEventInfo) {
            const { dateKey, id } = editingEventInfo;
            events[dateKey] = events[dateKey].filter(ev => ev.id !== id);
            if (events[dateKey].length === 0) delete events[dateKey];
            editingEventInfo = null;
        }

        if (isRepeatEnabled) {
            const daysOfWeek = Array.from(document.querySelectorAll('#repeatWeekdays input:checked')).map(cb => parseInt(cb.value));
            if (daysOfWeek.length === 0) {
                alert('Выберите хотя бы один день недели для повторения.');
                return;
            }
            
            const duration = parseInt(evRepeatCount.value);
            if (duration < 1 || duration > 53) {
                alert('Длительность должна быть от 1 до 53.');
                return;
            }
            
            const repeatConfig = { daysOfWeek, duration, unit: evRepeatUnit.value };
            const seriesId = generateId();
            const startDate = new Date(newDateKey + 'T00:00:00');
            
            const generated = generateRecurringEvents(baseEventData, startDate, repeatConfig);
            
            generated.forEach(ev => {
                const key = ev.dateKey;
                delete ev.dateKey;
                ev.id = generateId();
                ev.seriesId = seriesId;
                ev.repeatConfig = repeatConfig;
                
                if (!events[key]) events[key] = [];
                events[key].push(ev);
            });
            
        } else {
            const newEvent = {
                id: generateId(),
                ...baseEventData
            };
            if (!events[newDateKey]) events[newDateKey] = [];
            events[newDateKey].push(newEvent);
        }
        
        saveData(STORAGE_KEY, events);
        closeModal();
        
        selectedDate = new Date(newDateKey + 'T00:00:00');
        currentDate = new Date(selectedDate);
        
        renderMonth();
        renderAgenda();
    }
});

// Быстрое добавление через Inline
window.openInlineForm = (timeStr) => {
    inlineFormTime = timeStr;
    appContainer.classList.add('inline-form-active');
    renderAgenda();
    setTimeout(() => {
        const input = document.getElementById('inlineTitle');
        if (input) input.focus();
    }, 100);
};

window.closeInlineForm = () => {
    inlineFormTime = null;
    appContainer.classList.remove('inline-form-active');
    renderAgenda(true);
};

window.saveInlineEvent = (dateKey, timeStr) => {
    const titleInput = document.getElementById('inlineTitle');
    const descInput = document.getElementById('inlineDesc');
    const groupInput = document.getElementById('inlineGroup');
    
    const title = titleInput.value.trim();
    const desc = descInput.value.trim();
    const group = groupInput ? groupInput.value.trim() : '';
    
    if (!title) {
        alert('Пожалуйста, введите название события');
        titleInput.focus();
        return;
    }
    
    let eventColor = COLORS[0];
    if (group) {
        if (!knownGroups[group]) {
            knownGroups[group] = eventColor;
            localStorage.setItem(GROUPS_KEY, JSON.stringify(knownGroups));
            renderGroupDropdown(groupDropdownMenu, false);
        } else {
            eventColor = knownGroups[group];
        }
    }
    
    const endTime = addHalfHourToTime(timeStr);
    
    if (!events[dateKey]) events[dateKey] = [];
    events[dateKey].push({
        id: generateId(),
        time: timeStr,
        endTime: endTime,
        title: title,
        desc: desc,
        group: group,
        color: eventColor
    });
    
    saveData(STORAGE_KEY, events);
    inlineFormTime = null;
    appContainer.classList.remove('inline-form-active');
    renderMonth(); 
    renderAgenda(true);
};

window.openSmallAddModal = (timeStr) => {
    groupDropdownMenu.classList.add('hidden');

    editingEventInfo = null;
    editingSeriesId = null;
    modalTitle.textContent = 'Новое событие';
    
    evTitle.value = '';
    evDesc.value = '';
    evGroupInput.value = '';
    evDate.value = formatDateKey(selectedDate);
    evTime.value = timeStr;
    evEndTime.value = addHalfHourToTime(timeStr);
    
    selectedColor = COLORS[0];
    renderColorPicker();
    
    evRepeatCheckbox.checked = false;
    document.getElementById('repeatOptions').classList.add('hidden');
    document.querySelectorAll('#repeatWeekdays input').forEach(cb => cb.checked = false);
    evRepeatCount.value = 1;
    evRepeatUnit.value = 'weeks';
    
    // Очистка ДР
    bdName.value = '';
    bdDate.value = formatDateKey(selectedDate);
    bdDesc.value = '';

    switchTab('event');
    modal.classList.add('active');
    setTimeout(() => evTitle.focus(), 300);
};

// ==================== ВЫБОР МЕСЯЦА ====================
function openMonthPicker() {
    pickerDate = new Date(currentDate); 
    updateMonthPickerUI();
    monthPickerModal.classList.add('active');
}

function updateMonthPickerUI() {
    pickerYearLabel.textContent = pickerDate.getFullYear();
    pickerMonthsGrid.innerHTML = '';
    MONTHS_RU.forEach((monthName, index) => {
        const btn = document.createElement('button');
        btn.className = 'picker-month-item';
        if (index === pickerDate.getMonth()) btn.classList.add('active');
        btn.textContent = monthName;
        btn.addEventListener('click', () => {
            currentDate = new Date(pickerDate.getFullYear(), index, 1);
            renderMonth();
            closeMonthPicker();
        });
        pickerMonthsGrid.appendChild(btn);
    });
    jumpToDateInput.value = formatDateKey(pickerDate);
}

function closeMonthPicker() { monthPickerModal.classList.remove('active'); }

document.getElementById('monthPickerBtn').addEventListener('click', openMonthPicker);
document.getElementById('closeMonthPickerBtn').addEventListener('click', closeMonthPicker);
document.getElementById('pickerPrevYear').addEventListener('click', () => { pickerDate.setFullYear(pickerDate.getFullYear() - 1); updateMonthPickerUI(); });
document.getElementById('pickerNextYear').addEventListener('click', () => { pickerDate.setFullYear(pickerDate.getFullYear() + 1); updateMonthPickerUI(); });

jumpToDateInput.addEventListener('change', (e) => {
    const val = e.target.value;
    if (!val) return;
    const [y, m, d] = val.split('-');
    const newDate = new Date(y, m - 1, d);
    currentDate = new Date(newDate);
    selectedDate = new Date(newDate);
    inlineFormTime = null;
    appContainer.classList.remove('inline-form-active');
    renderMonth();
    renderAgenda();
    closeMonthPicker();
});
monthPickerModal.addEventListener('click', (e) => { if (e.target === monthPickerModal) closeMonthPicker(); });

// ==================== НАВИГАЦИЯ ====================
document.getElementById('prevMonthBtn').addEventListener('click', () => {
    if (isCalendarExpanded) {
        currentDate.setMonth(currentDate.getMonth() - 1);
    } else {
        selectedDate.setDate(selectedDate.getDate() - 7);
        currentDate.setDate(currentDate.getDate() - 7);
        renderAgenda();
    }
    renderMonth();
});

document.getElementById('nextMonthBtn').addEventListener('click', () => {
    if (isCalendarExpanded) {
        currentDate.setMonth(currentDate.getMonth() + 1);
    } else {
        selectedDate.setDate(selectedDate.getDate() + 7);
        currentDate.setDate(currentDate.getDate() + 7);
        renderAgenda();
    }
    renderMonth();
});

document.getElementById('todayBtn').addEventListener('click', () => {
    const now = new Date();
    currentDate = new Date(now);
    selectedDate = new Date(now);
    inlineFormTime = null;
    appContainer.classList.remove('inline-form-active');
    renderMonth();
    renderAgenda();
});

// ==================== ИНИЦИАЛИЗАЦИЯ ====================
viewToggleBtn.textContent = isCalendarExpanded ? 'Расписание' : 'Календарь';
selectedDate = new Date();
currentDate = new Date();
renderGroupDropdown(groupDropdownMenu, false);
renderMonth();
renderAgenda();