function qualityLevels(player: any): any {
    return typeof player.qualityLevels === 'function' ? player.qualityLevels() : null;
}

function isAuto(levels: any): boolean {
    for (let index = 0; index < levels.length; index++) {
        if (!levels[index].enabled) {
            return false;
        }
    }
    return true;
}

function setAuto(levels: any) {
    const currentLevel =
        typeof levels.selectedIndex === 'number' && levels.selectedIndex >= 0 && levels.selectedIndex < levels.length
            ? levels[levels.selectedIndex]
            : null;

    for (let index = 0; index < levels.length; index++) {
        if (levels[index] !== currentLevel) {
            levels[index].enabled = true;
        }
    }

    if (currentLevel) {
        currentLevel.enabled = true;
    }
}

function setQuality(levels: any, selectedLevel: any) {
    if (selectedLevel.enabled) {
        const spareLevel = Array.from({length: levels.length}, (_, index) => levels[index]).find(level => level !== selectedLevel);

        if (spareLevel) {
            spareLevel.enabled = true;
            selectedLevel.enabled = false;
        }
    }

    selectedLevel.enabled = true;

    for (let index = 0; index < levels.length; index++) {
        if (levels[index] !== selectedLevel) {
            levels[index].enabled = false;
        }
    }
}

function isSelectedQuality(levels: any, selectedLevel: any): boolean {
    return !isAuto(levels) && selectedLevel.enabled;
}

function qualityLabel(level: any): string {
    return level.height ? `${level.height}p` : level.label || 'Unknown';
}

export function createQualitySelectorPlugin(videojsInstance: any) {
    const MenuButton = videojsInstance.getComponent('MenuButton');
    const MenuItem = videojsInstance.getComponent('MenuItem');

    class AutoQualityMenuItem extends MenuItem {
        constructor(player: any, options: any) {
            const levels = qualityLevels(player);
            options.label = 'Auto';
            options.selected = !!levels && isAuto(levels);
            super(player, options);
            const updateSelection = () => this.selected(isAuto(levels));
            this.on(player, 'qualityselectionchange', updateSelection);
            this.on('dispose', () => this.off(player, 'qualityselectionchange', updateSelection));
        }

        handleClick() {
            super.handleClick();
            const levels = qualityLevels(this.player_);
            if (levels) {
                setAuto(levels);
                this.player_.trigger('qualityselectionchange');
            }
        }
    }

    class QualityMenuItem extends MenuItem {
        private level: any;

        constructor(player: any, options: any) {
            const levels = qualityLevels(player);
            options.label = qualityLabel(options.level);
            options.selected = !!levels && isSelectedQuality(levels, options.level);
            super(player, options);
            this.level = options.level;
            const updateSelection = () => this.selected(isSelectedQuality(levels, this.level));
            this.on(player, 'qualityselectionchange', updateSelection);
            this.on('dispose', () => this.off(player, 'qualityselectionchange', updateSelection));
        }

        handleClick() {
            super.handleClick();
            const levels = qualityLevels(this.player_);
            if (levels) {
                setQuality(levels, this.level);
                this.player_.trigger('qualityselectionchange');
            }
        }
    }

    class QualitySelectorButton extends MenuButton {
        private levels: any;
        private updateMenu: () => void;

        constructor(player: any, options: any) {
            super(player, options);
            this.levels = qualityLevels(player);
            this.updateMenu = () => this.update();
            if (this.levels) {
                this.levels.addEventListener('addqualitylevel', this.updateMenu);
                this.levels.addEventListener('removequalitylevel', this.updateMenu);
            }
            this.on('dispose', () => {
                if (this.levels) {
                    this.levels.removeEventListener('addqualitylevel', this.updateMenu);
                    this.levels.removeEventListener('removequalitylevel', this.updateMenu);
                }
            });
        }

        createItems(items: any[] = []) {
            const levels = qualityLevels(this.player_);
            if (!levels || levels.length < 2) {
                return items;
            }

            items.push(new AutoQualityMenuItem(this.player_, {selectable: true, multiSelectable: false}));
            for (let index = 0; index < levels.length; index++) {
                items.push(
                    new QualityMenuItem(this.player_, {
                        level: levels[index],
                        selectable: true,
                        multiSelectable: false,
                    })
                );
            }
            return items;
        }

        buildCSSClass() {
            return `vjs-quality-selector-button vjs-control ${super.buildCSSClass()}`;
        }
    }

    videojsInstance.registerComponent('customQualitySelectorButton', QualitySelectorButton);
}
